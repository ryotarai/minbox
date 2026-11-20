package server

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/fstest"

	"github.com/ryotarai/minbox/internal/notify"
	"github.com/ryotarai/minbox/internal/webpush"
)

// fakePushService is a push service on loopback: it keeps what it was sent and answers status.
// No real push service (FCM, Apple, Mozilla) is ever contacted.
type fakePushService struct {
	mu     sync.Mutex
	srv    *httptest.Server
	status int
	reqs   []fakePushReq
}

type fakePushReq struct {
	path string
	hdr  http.Header
	body []byte
}

func newFakePushService(t *testing.T) *fakePushService {
	f := &fakePushService{status: 201}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		f.mu.Lock()
		f.reqs = append(f.reqs, fakePushReq{path: r.URL.Path, hdr: r.Header.Clone(), body: b})
		code := f.status
		f.mu.Unlock()
		w.WriteHeader(code)
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakePushService) all() []fakePushReq {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]fakePushReq(nil), f.reqs...)
}

// pushReceiver is a browser's subscription keys.
type pushReceiver struct {
	key  *ecdh.PrivateKey
	auth []byte
}

func newPushReceiver(t *testing.T) *pushReceiver {
	k, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	a := make([]byte, 16)
	_, _ = rand.Read(a)
	return &pushReceiver{key: k, auth: a}
}

func (p *pushReceiver) keys() map[string]string {
	return map[string]string{"p256dh": base64.RawURLEncoding.EncodeToString(p.key.PublicKey().Bytes()), "auth": base64.RawURLEncoding.EncodeToString(p.auth)}
}

func (p *pushReceiver) open(t *testing.T, r fakePushReq) pushPayload {
	t.Helper()
	pt, err := webpush.Decrypt(r.body, p.key, p.auth)
	if err != nil {
		t.Fatalf("decrypt: %v", err)
	}
	var out pushPayload
	if err := json.Unmarshal(pt, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func (e *env) subscribePush(f *fakePushService, path string, rcv *pushReceiver, extra map[string]any) map[string]any {
	e.t.Helper()
	body := map[string]any{"endpoint": f.srv.URL + path, "keys": rcv.keys(), "label": "Phone"}
	for k, v := range extra {
		body[k] = v
	}
	code, obj, _ := e.do("POST", "/api/v3/push/subscriptions", body, nil)
	if code != 201 {
		e.t.Fatalf("subscribe: %d %v", code, obj)
	}
	return obj
}

func TestPushKeyAndSubscriptionAPI(t *testing.T) {
	e := newEnv(t)
	code, info, _ := e.do("GET", "/api/v3/push", nil, nil)
	if code != 200 {
		t.Fatalf("info: %d %v", code, info)
	}
	key, _ := info["public_key"].(string)
	if raw, err := base64.RawURLEncoding.DecodeString(key); err != nil || len(raw) != 65 {
		t.Fatalf("public key %q: %v", key, err)
	}
	fi, err := os.Stat(filepath.Join(e.dir, vapidFile))
	if err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("vapid file: %v %v", fi, err)
	}
	// Browser auth only: an unpaired browser gets nothing.
	if code, _, _ := e.do("GET", "/api/v3/push", nil, map[string]string{"Cookie": ""}); code != 401 {
		t.Fatalf("unpaired: %d", code)
	}
	if code, _, _ := e.do("POST", "/api/v3/push/subscriptions", map[string]any{}, map[string]string{"Cookie": ""}); code != 401 {
		t.Fatalf("unpaired subscribe: %d", code)
	}

	f := newFakePushService(t)
	rcv := newPushReceiver(t)
	sub := e.subscribePush(f, "/push/SECRETtoken1234", rcv, nil)
	if sub["events"] != "all" || sub["label"] != "Phone" || sub["current_device"] != true || sub["device_name"] != "Test browser" {
		t.Fatalf("sub = %v", sub)
	}
	raw, _ := json.Marshal(sub)
	if strings.Contains(string(raw), "SECRETtoken") {
		t.Fatalf("endpoint in full: %s", raw)
	}
	// The same endpoint again updates the one subscription.
	again := e.subscribePush(f, "/push/SECRETtoken1234", rcv, map[string]any{"label": "Phone 2"})
	if again["id"] != sub["id"] || again["label"] != "Phone 2" {
		t.Fatalf("again = %v", again)
	}
	_, info, _ = e.do("GET", "/api/v3/push", nil, nil)
	if subs := info["subscriptions"].([]any); len(subs) != 1 {
		t.Fatalf("subs = %v", subs)
	}

	// Bad requests.
	for name, body := range map[string]map[string]any{
		"http elsewhere": {"endpoint": "http://push.example/x", "keys": rcv.keys()},
		"no keys":        {"endpoint": "https://push.example/x"},
		"bad events":     {"endpoint": "https://push.example/x", "keys": rcv.keys(), "events": "some"},
	} {
		if code, obj, _ := e.do("POST", "/api/v3/push/subscriptions", body, nil); code != 400 {
			t.Errorf("%s: %d %v", name, code, obj)
		}
	}

	id := sub["id"].(string)
	if code, obj, _ := e.do("PATCH", "/api/v3/push/subscriptions/"+id, map[string]any{"events": "action"}, nil); code != 200 || obj["events"] != "action" {
		t.Fatalf("patch: %d %v", code, obj)
	}
	if code, _, _ := e.do("PATCH", "/api/v3/push/subscriptions/"+id, map[string]any{"events": "x"}, nil); code != 400 {
		t.Fatalf("bad patch: %d", code)
	}

	// Send test: the fake push service gets an encrypted, VAPID-signed message.
	code, res, _ := e.do("POST", "/api/v3/push/subscriptions/"+id+"/test", nil, nil)
	if code != 200 || res["ok"] != true {
		t.Fatalf("test: %d %v", code, res)
	}
	reqs := f.all()
	if len(reqs) != 1 || reqs[0].path != "/push/SECRETtoken1234" {
		t.Fatalf("reqs = %v", reqs)
	}
	h := reqs[0].hdr
	if h.Get("Content-Encoding") != "aes128gcm" || h.Get("Urgency") != "high" || h.Get("TTL") == "" || !strings.HasPrefix(h.Get("Authorization"), "vapid t=") || !strings.HasSuffix(h.Get("Authorization"), ", k="+key) {
		t.Fatalf("headers = %v", h)
	}
	if p := rcv.open(t, reqs[0]); p.Title != "minbox: test notification" || p.URL != "/#v=settings&ss=notifications" {
		t.Fatalf("payload = %+v", p)
	}
	_, info, _ = e.do("GET", "/api/v3/push", nil, nil)
	if s0 := info["subscriptions"].([]any)[0].(map[string]any); s0["last_ok_at"] == nil || s0["last_error"] != "" {
		t.Fatalf("after test: %v", s0)
	}

	// A refusing push service is a result, recorded on the subscription.
	f.status = 400
	_, res, _ = e.do("POST", "/api/v3/push/subscriptions/"+id+"/test", nil, nil)
	if res["ok"] != false || !strings.Contains(res["error"].(string), "400") {
		t.Fatalf("failed test: %v", res)
	}
	_, info, _ = e.do("GET", "/api/v3/push", nil, nil)
	if s0 := info["subscriptions"].([]any)[0].(map[string]any); !strings.Contains(s0["last_error"].(string), "400") {
		t.Fatalf("after failed test: %v", s0)
	}

	// 410: the subscription is gone and forgotten.
	f.status = 410
	_, res, _ = e.do("POST", "/api/v3/push/subscriptions/"+id+"/test", nil, nil)
	if res["ok"] != false || res["removed"] != true {
		t.Fatalf("410 test: %v", res)
	}
	_, info, _ = e.do("GET", "/api/v3/push", nil, nil)
	if subs := info["subscriptions"].([]any); len(subs) != 0 {
		t.Fatalf("410 kept: %v", subs)
	}

	// Unsubscribe.
	sub = e.subscribePush(f, "/push/other", rcv, nil)
	if code, _, _ := e.do("DELETE", "/api/v3/push/subscriptions/"+sub["id"].(string), nil, nil); code != 200 {
		t.Fatalf("delete: %d", code)
	}
	if code, _, _ := e.do("DELETE", "/api/v3/push/subscriptions/"+sub["id"].(string), nil, nil); code != 404 {
		t.Fatalf("delete again: %d", code)
	}
}

func TestPushOnAgentMessages(t *testing.T) {
	e := newEnv(t)
	e.srv.push.delays = nil
	all := newFakePushService(t)
	action := newFakePushService(t)
	rAll, rAction := newPushReceiver(t), newPushReceiver(t)
	e.subscribePush(all, "/all", rAll, nil)
	e.subscribePush(action, "/action", rAction, map[string]any{"events": "action"})

	sess := e.createSession()
	code, sent, _ := e.do("POST", "/api/agent/messages", map[string]any{"task_status": "working", "body": "# Plan\n\nThe **body**\nof it.", "thread_title": "The plan"}, bearer(sess))
	if code != 201 {
		t.Fatalf("send: %d %v", code, sent)
	}
	e.srv.pushWait()
	if len(all.all()) != 1 || len(action.all()) != 0 {
		t.Fatalf("pushes: %d %d", len(all.all()), len(action.all()))
	}
	p := rAll.open(t, all.all()[0])
	thread := sent["thread_id"].(string)
	if p.Title != "The plan" || !strings.Contains(p.Body, "# Plan The **body** of it.") || p.URL != "/#s="+sess.ID+"&t="+thread || p.Tag != "thread:"+thread {
		t.Fatalf("payload = %+v", p)
	}
	if h := all.all()[0].hdr; h.Get("Urgency") != "normal" || h.Get("Topic") == "" {
		t.Fatalf("headers = %v", h)
	}

	// A message that needs the person reaches both, urgent.
	q := "Which one?\n\n:::question\nA or B?\n- [ ] A\n- [ ] B\n:::"
	if code, r, _ := e.do("POST", "/api/agent/messages", map[string]any{"task_status": "working", "body": q, "thread_id": thread}, bearer(sess)); code != 201 {
		t.Fatalf("send: %d %v", code, r)
	}
	e.srv.pushWait()
	if len(all.all()) != 2 || len(action.all()) != 1 {
		t.Fatalf("pushes: %d %d", len(all.all()), len(action.all()))
	}
	p = rAction.open(t, action.all()[0])
	if !strings.HasPrefix(p.Title, "Needs you: ") || action.all()[0].hdr.Get("Urgency") != "high" {
		t.Fatalf("needs you: %+v %v", p, action.all()[0].hdr)
	}

	// The push service says the "all" subscription is gone: it is forgotten, the other stays.
	all.mu.Lock()
	all.status = 410
	all.mu.Unlock()
	if code, r, _ := e.do("POST", "/api/agent/messages", map[string]any{"task_status": "working", "body": q, "thread_id": thread}, bearer(sess)); code != 201 {
		t.Fatalf("send: %d %v", code, r)
	}
	e.srv.pushWait()
	subs, _ := e.st.ListPushSubscriptions(context.Background())
	if len(subs) != 1 || !strings.HasSuffix(subs[0].Endpoint, "/action") {
		t.Fatalf("subs after 410: %+v", subs)
	}

	// Revoking the device forgets its subscriptions.
	if code, _, _ := e.do("DELETE", "/api/devices/"+subs[0].DeviceID, nil, nil); code != 200 {
		t.Fatalf("revoke: %d", code)
	}
	if subs, _ := e.st.ListPushSubscriptions(context.Background()); len(subs) != 0 {
		t.Fatalf("subs after revoke: %+v", subs)
	}
}

func TestPushPayloadOfTaskMessage(t *testing.T) {
	n := notify.Notification{Session: "Sess", Project: "Proj", Title: "Subject", ThreadID: "thr_1", TaskID: "tsk_1", TaskTitle: "Ship it", TaskStatus: "done", Body: strings.Repeat("word ", 200)}
	out := pushFromNotification(n, "/#v=task&k=tsk_1&m=msg_1")
	p := out.payload
	if p.Title != "Done: Ship it" || p.Tag != "task:tsk_1" || p.URL != "/#v=task&k=tsk_1&m=msg_1" || !strings.HasPrefix(p.Body, "Proj · Sess: word word") || len([]rune(p.Body)) != pushBodyMax {
		t.Fatalf("payload = %+v", p)
	}
	b, _ := json.Marshal(p)
	if len(b) > webpush.MaxPayload {
		t.Fatalf("payload of %d bytes", len(b))
	}
}

func TestManifestAndServiceWorkerServedWithoutAuth(t *testing.T) {
	e := newEnv(t)
	e.srv.web = fstest.MapFS{
		"index.html":           {Data: []byte("<html>app</html>")},
		"manifest.webmanifest": {Data: []byte(`{"name":"minbox"}`)},
		"sw.js":                {Data: []byte("self.addEventListener('push', () => {})")},
	}
	e.srv.handler = e.srv.routes()
	for path, ctype := range map[string]string{"/manifest.webmanifest": "application/manifest+json", "/sw.js": "javascript"} {
		resp, err := http.Get(e.ts.URL + path) // no cookie: the browser fetches the manifest without credentials
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != 200 || !strings.Contains(resp.Header.Get("Content-Type"), ctype) || resp.Header.Get("Cache-Control") != "no-cache" {
			t.Fatalf("%s: %d %v", path, resp.StatusCode, resp.Header)
		}
	}
}
