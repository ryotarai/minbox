package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/ryotarai/minbox/internal/notify"
	"github.com/ryotarai/minbox/internal/store"
	"github.com/ryotarai/minbox/internal/webpush"
)

// Web Push: a browser (a phone's home-screen app, usually) subscribes on Settings › Notifications
// and gets a system notification for each new message from an agent, the same messages the
// notification destinations (Slack) get. Subscriptions belong to the paired device that made
// them: revoking the device forgets them. The server's VAPID key pair is made once and kept in
// <data dir>/vapid-key (0600). See docs/pwa.md.

const vapidFile = "vapid-key"

// pushState is the server's Web Push sender.
type pushState struct {
	once  sync.Once
	vapid *webpush.VAPID
	err   error

	// client posts to the push services; delays are the waits before the retries of a failed send
	// (tests shorten them).
	client *http.Client
	delays []time.Duration
	wg     sync.WaitGroup
}

func (s *Server) vapid() (*webpush.VAPID, error) {
	p := &s.push
	p.once.Do(func() {
		p.vapid, p.err = webpush.LoadOrCreateVAPID(filepath.Join(s.cfg.DataDir, vapidFile))
		if p.err != nil {
			log.Printf("push: %v", p.err)
		}
	})
	return p.vapid, p.err
}

func (s *Server) pushClient() *http.Client {
	if s.push.client != nil {
		return s.push.client
	}
	return &http.Client{Timeout: 15 * time.Second}
}

// pushWait blocks until every push started so far has finished (tests).
func (s *Server) pushWait() { s.push.wg.Wait() }

// pushPayload is what the service worker gets (web/public/sw.js).
type pushPayload struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	// URL: the same-origin link the notification opens ("/#v=task&k=…").
	URL string `json:"url"`
	// Tag: notifications with the same tag replace each other (one per task or thread).
	Tag string `json:"tag"`
}

// pushOut is one message to send: the payload and how urgent it is.
type pushOut struct {
	payload     pushPayload
	needsAction bool
	test        bool
}

const pushBodyMax = 300

// pushFromNotification builds the push of an agent message: link is the same-origin link.
func pushFromNotification(n notify.Notification, link string) pushOut {
	head := n.TaskTitle
	if head == "" {
		head = n.Title
	}
	if head == "" {
		head = n.Session
	}
	switch {
	case n.NeedsAction:
		head = "Needs you: " + head
	case n.TaskStatus == "done":
		head = "Done: " + head
	}
	who := n.Session
	if n.Project != "" && n.Project != n.Session {
		who = n.Project + " · " + n.Session
	}
	body := strings.Join(strings.Fields(n.Body), " ")
	if who != "" {
		body = who + ": " + body
	}
	tag := "thread:" + n.ThreadID
	if n.TaskID != "" {
		tag = "task:" + n.TaskID
	}
	return pushOut{payload: pushPayload{Title: clip(head, 120), Body: clip(body, pushBodyMax), URL: link, Tag: tag}, needsAction: n.NeedsAction}
}

func clip(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)
	return strings.TrimSpace(string(r[:n-1])) + "…"
}

// pushAgentMessage sends the push of an agent message to every subscription that wants it, in the
// background.
func (s *Server) pushAgentMessage(n notify.Notification, link string) {
	out := pushFromNotification(n, link)
	s.push.wg.Add(1)
	go func() {
		defer s.push.wg.Done()
		ctx := context.Background()
		subs, err := s.store.ListPushSubscriptions(ctx)
		if err != nil {
			log.Printf("push: %v", err)
			return
		}
		for _, sub := range subs {
			if sub.Events == notify.EventsAction && !out.needsAction {
				continue
			}
			sub := sub
			s.push.wg.Add(1)
			go func() {
				defer s.push.wg.Done()
				_, _ = s.sendPush(ctx, &sub, out, true)
			}()
		}
	}()
}

// sendPush sends one message to one subscription and records the result: a subscription the push
// service says is gone, or whose device was revoked, is forgotten.
func (s *Server) sendPush(ctx context.Context, sub *store.PushSubscription, out pushOut, retry bool) (gone bool, err error) {
	if sub.DeviceID != "" {
		if _, ok := s.lookupDevice(sub.DeviceID); !ok {
			_ = s.store.DeletePushSubscription(ctx, sub.ID)
			s.hub.publish(Event{Type: "notifications"})
			return true, errors.New("the device of this subscription is no longer paired")
		}
	}
	v, err := s.vapid()
	if err != nil {
		return false, err
	}
	ws, err := webpush.ParseSubscription(sub.Endpoint, sub.P256dh, sub.Auth)
	if err != nil {
		return false, err
	}
	payload, _ := json.Marshal(out.payload)
	o := webpush.Options{TTL: 6 * time.Hour, Urgency: "normal", Topic: out.payload.Tag, Subject: s.pushSubject(ctx)}
	if out.needsAction || out.test {
		o.TTL, o.Urgency = 24*time.Hour, "high"
	}
	var res webpush.Result
	delays := s.push.delays
	if !retry {
		delays = nil
	}
	for attempt := 0; ; attempt++ {
		res, err = v.Send(ctx, s.pushClient(), ws, payload, o)
		if err == nil || res.Gone || attempt >= len(delays) || !pushRetryable(res, err) {
			break
		}
		t := time.NewTimer(delays[attempt])
		select {
		case <-t.C:
			continue
		case <-ctx.Done():
			t.Stop()
		}
		break
	}
	if res.Gone {
		_ = s.store.DeletePushSubscription(ctx, sub.ID)
		s.hub.publish(Event{Type: "notifications"})
		return true, err
	}
	msg := ""
	if err != nil {
		msg = err.Error()
		log.Printf("push: %s failed: %s", sub.ID, msg)
	}
	if e := s.store.RecordPushResult(ctx, sub.ID, s.nowFn(), msg); e != nil && !errors.Is(e, store.ErrNotFound) {
		log.Printf("push: record: %v", e)
	}
	s.hub.publish(Event{Type: "notifications"})
	return false, err
}

// pushRetryable: a transport error, 429 or a 5xx is worth another try; any other answer is not.
func pushRetryable(res webpush.Result, err error) bool {
	var pe *webpush.Error
	if !errors.As(err, &pe) {
		return true
	}
	return res.Status == 429 || res.Status >= 500
}

// pushSubject is the VAPID contact: the public URL when it is https, else the project's page.
func (s *Server) pushSubject(ctx context.Context) string {
	if u, err := url.Parse(strings.TrimSpace(s.publicURL(ctx))); err == nil && u.Scheme == "https" && u.Host != "" {
		return "https://" + u.Host
	}
	return "https://github.com/ryotarai/minbox"
}

// ---- API ----

type pushView struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	// EndpointSHA256 lets a browser find its own subscription (hex SHA-256 of its endpoint); the
	// endpoint itself is a secret and only shown masked.
	EndpointSHA256 string     `json:"endpoint_sha256"`
	Endpoint       string     `json:"endpoint"`
	DeviceID       string     `json:"device_id"`
	DeviceName     string     `json:"device_name"`
	CurrentDevice  bool       `json:"current_device"`
	UserAgent      string     `json:"user_agent"`
	Events         string     `json:"events"`
	CreatedAt      time.Time  `json:"created_at"`
	LastOKAt       *time.Time `json:"last_ok_at"`
	LastError      string     `json:"last_error"`
	LastErrorAt    *time.Time `json:"last_error_at"`
}

func (s *Server) viewPush(r *http.Request, p *store.PushSubscription) pushView {
	sum := sha256.Sum256([]byte(p.Endpoint))
	v := pushView{
		ID: p.ID, Label: p.Label, EndpointSHA256: hex.EncodeToString(sum[:]), Endpoint: notify.MaskSecret(p.Endpoint),
		DeviceID: p.DeviceID, UserAgent: p.UserAgent, Events: p.Events, CreatedAt: p.CreatedAt,
		LastOKAt: p.LastOKAt, LastError: p.LastError, LastErrorAt: p.LastErrorAt,
	}
	if d, ok := s.lookupDevice(p.DeviceID); ok {
		v.DeviceName = d.Name
	}
	if t := trustOf(r); t.device != nil && t.device.ID == p.DeviceID {
		v.CurrentDevice = true
	}
	return v
}

// GET /api/v3/push: {public_key, subscriptions}. public_key is the VAPID key a browser subscribes
// with.
func (s *Server) pushInfo(w http.ResponseWriter, r *http.Request) {
	v, err := s.vapid()
	if err != nil {
		httpError(w, 500, "push key: "+err.Error())
		return
	}
	subs, err := s.store.ListPushSubscriptions(r.Context())
	if err != nil {
		storeError(w, err)
		return
	}
	out := []pushView{}
	for i := range subs {
		out = append(out, s.viewPush(r, &subs[i]))
	}
	writeJSON(w, 200, map[string]any{"public_key": v.PublicKey(), "subscriptions": out})
}

// pushEndpointOK: an https push service, or (for tests and a local fake) http on loopback.
func pushEndpointOK(endpoint string) bool {
	u, err := url.Parse(endpoint)
	if err != nil || u.Host == "" {
		return false
	}
	return u.Scheme == "https" || (u.Scheme == "http" && loopbackHost(u.Host))
}

// POST /api/v3/push/subscriptions {endpoint, keys: {p256dh, auth}, label?, events?, old_endpoint?}:
// stores this browser's subscription (again: the same endpoint updates it). old_endpoint is a
// subscription it replaces (the service worker re-subscribing on pushsubscriptionchange).
func (s *Server) pushSubscribe(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Endpoint string `json:"endpoint"`
		Keys     struct {
			P256dh string `json:"p256dh"`
			Auth   string `json:"auth"`
		} `json:"keys"`
		Label       string `json:"label"`
		Events      string `json:"events"`
		OldEndpoint string `json:"old_endpoint"`
	}
	if !decode(w, r, &req) {
		return
	}
	if _, err := webpush.ParseSubscription(req.Endpoint, req.Keys.P256dh, req.Keys.Auth); err != nil {
		httpError(w, 400, err.Error())
		return
	}
	if !pushEndpointOK(req.Endpoint) || len(req.Endpoint) > 2048 {
		httpError(w, 400, "endpoint must be an https URL")
		return
	}
	if req.Events != "" && req.Events != notify.EventsAll && req.Events != notify.EventsAction {
		httpError(w, 400, "events must be all or action")
		return
	}
	p := &store.PushSubscription{Endpoint: strings.TrimSpace(req.Endpoint), P256dh: req.Keys.P256dh, Auth: req.Keys.Auth, Events: req.Events, UserAgent: clip(r.UserAgent(), 300), Label: clip(strings.TrimSpace(req.Label), 80)}
	if t := trustOf(r); t.device != nil {
		p.DeviceID = t.device.ID
		if p.Label == "" {
			p.Label = t.device.Name
		}
	}
	if old := strings.TrimSpace(req.OldEndpoint); old != "" && old != p.Endpoint {
		_ = s.store.DeletePushSubscriptionByEndpoint(r.Context(), old)
	}
	if err := s.store.SavePushSubscription(r.Context(), p); err != nil {
		storeError(w, err)
		return
	}
	s.hub.publish(Event{Type: "notifications"})
	writeJSON(w, 201, s.viewPush(r, p))
}

// PATCH /api/v3/push/subscriptions/{id} {events}.
func (s *Server) pushPatch(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Events string `json:"events"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.Events != notify.EventsAll && req.Events != notify.EventsAction {
		httpError(w, 400, "events must be all or action")
		return
	}
	id := r.PathValue("id")
	if err := s.store.SetPushEvents(r.Context(), id, req.Events); err != nil {
		storeError(w, err)
		return
	}
	p, err := s.store.GetPushSubscription(r.Context(), id)
	if err != nil {
		storeError(w, err)
		return
	}
	s.hub.publish(Event{Type: "notifications"})
	writeJSON(w, 200, s.viewPush(r, p))
}

// DELETE /api/v3/push/subscriptions/{id}.
func (s *Server) pushUnsubscribe(w http.ResponseWriter, r *http.Request) {
	if err := s.store.DeletePushSubscription(r.Context(), r.PathValue("id")); err != nil {
		storeError(w, err)
		return
	}
	s.hub.publish(Event{Type: "notifications"})
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// POST /api/v3/push/subscriptions/{id}/test: sends a sample once and answers with the outcome
// (200 either way: a refusing push service is a result, not a server error).
func (s *Server) pushTest(w http.ResponseWriter, r *http.Request) {
	p, err := s.store.GetPushSubscription(r.Context(), r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	out := pushOut{test: true, payload: pushPayload{Title: "minbox: test notification", Body: "This is how minbox tells you an agent needs you.", URL: "/#v=settings&ss=notifications", Tag: "test"}}
	gone, err := s.sendPush(r.Context(), p, out, false)
	res := map[string]any{"ok": err == nil}
	if err != nil {
		res["error"] = err.Error()
	}
	if gone {
		res["removed"] = true
	}
	writeJSON(w, 200, res)
}

// forgetDevicePush drops the subscriptions of a revoked device.
func (s *Server) forgetDevicePush(deviceID string) {
	if n, err := s.store.DeleteDevicePushSubscriptions(context.Background(), deviceID); err != nil {
		log.Printf("push: %v", err)
	} else if n > 0 {
		s.hub.publish(Event{Type: "notifications"})
	}
}
