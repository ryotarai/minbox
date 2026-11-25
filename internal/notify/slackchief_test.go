package notify

import (
	"context"
	"fmt"
	"net/http"
	"testing"
	"time"
)

// With Chief on, a new DM goes to Chief as it is (a #project prefix stays in the text), without the
// project pick; the DM's Slack thread becomes the task's, so Chief's answer about it is a reply under
// the DM, and the person's next reply there comes back about that task.
func TestInboundNewDMGoesToChief(t *testing.T) {
	r := newInRig(t, map[string]any{"pick_project": true})
	r.in.chief = true
	r.in.pick = "other"
	ctx := context.Background()
	now := r.now.Unix()
	dm1, dm2 := ts(now+10, 1), ts(now+20, 1)
	s := &slackScript{history: []map[string]any{
		msg("U0ME", "#other do the thing", dm2, nil),
		msg("U0ME", "how are things going?", dm1, nil),
	}}
	var posts []map[string]any
	h := s.handler()
	f := newFakeSlackAPI(t, func(c appCall, n int) (int, http.Header, string) {
		if c.method == "chat.postMessage" {
			posts = append(posts, c.body)
			return 200, nil, `{"ok":true,"channel":"` + dmChan + `","ts":"` + ts(now+40, 1) + `"}`
		}
		return h(c, n)
	})
	w := r.worker(t)
	w.cycle(ctx)
	if fmt.Sprint(r.in.toChief) != "[how are things going? #other do the thing]" {
		t.Fatalf("to Chief = %q", r.in.toChief)
	}
	if len(r.in.threads) != 0 || len(r.in.picked) != 0 {
		t.Fatalf("took the project pick: threads=%q picked=%q", r.in.threads, r.in.picked)
	}
	if methods(f)["reactions.add"] != 2 {
		t.Fatalf("no 👀 ack: %v", methods(f))
	}
	th, ok, _ := r.st.GetSlackTaskThread(ctx, r.dest.ID, "tsk_chief1")
	if !ok || th.ChannelID != dmChan || th.TS != dm1 || th.ThreadID != "thr_chief" {
		t.Fatalf("binding = %+v ok=%v", th, ok)
	}
	// Chief's answer about the task: a reply under the DM.
	if err := w.app.Send(ctx, Notification{Title: "t", Body: "All green.", ThreadID: "thr_chief", TaskID: "tsk_chief1", TaskTitle: "how are things going?"}); err != nil {
		t.Fatal(err)
	}
	if len(posts) != 1 || posts[0]["thread_ts"] != dm1 {
		t.Fatalf("posts = %v", posts)
	}
	// The person's reply under the DM: about Chief's task.
	s.replies = map[string][]map[string]any{dm1: {msg("U0ME", "thanks", ts(now+50, 1), nil)}}
	w.cycle(ctx)
	w.cycle(ctx)
	if fmt.Sprint(r.in.replies) != "[thr_chief#tsk_chief1:thanks]" || len(r.in.toChief) != 2 {
		t.Fatalf("replies=%q toChief=%q", r.in.replies, r.in.toChief)
	}
}

// Chief off (or given up on): a new DM takes the project pick as before.
func TestInboundNewDMWithoutChiefTakesThePick(t *testing.T) {
	r := newInRig(t, map[string]any{"pick_project": true})
	r.in.pick = "other"
	s := &slackScript{history: []map[string]any{msg("U0ME", "fix the build", ts(r.now.Unix()+10, 1), nil)}}
	newFakeSlackAPI(t, s.handler())
	w := r.worker(t)
	w.cycle(context.Background())
	if len(r.in.toChief) != 0 || fmt.Sprint(r.in.threads) != "[other|main|fix the build]" || len(r.in.picked) != 1 {
		t.Fatalf("toChief=%q threads=%q picked=%q", r.in.toChief, r.in.threads, r.in.picked)
	}
}

// Past slackChiefPerHour new DMs to Chief within an hour, a new DM takes the project pick (a looping
// sender cannot flood Chief); an hour later Chief takes them again.
func TestInboundChiefCapFallsBack(t *testing.T) {
	r := newInRig(t, map[string]any{"pick_project": false})
	r.in.chief = true
	ctx := context.Background()
	w := r.worker(t)
	for i := 0; i < slackChiefPerHour; i++ {
		if err := w.newThread(ctx, dmChan, ts(r.now.Unix()+int64(i), 1), fmt.Sprint("dm ", i), nil); err != nil {
			t.Fatal(err)
		}
	}
	if len(r.in.toChief) != slackChiefPerHour || len(r.in.threads) != 0 {
		t.Fatalf("toChief=%d threads=%q", len(r.in.toChief), r.in.threads)
	}
	if err := w.newThread(ctx, dmChan, ts(r.now.Unix()+100, 1), "one more", nil); err != nil {
		t.Fatal(err)
	}
	if len(r.in.toChief) != slackChiefPerHour || fmt.Sprint(r.in.threads) != "[|main|one more]" {
		t.Fatalf("past the cap: toChief=%d threads=%q", len(r.in.toChief), r.in.threads)
	}
	r.now = r.now.Add(time.Hour + time.Minute)
	if err := w.newThread(ctx, dmChan, ts(r.now.Unix(), 1), "later", nil); err != nil {
		t.Fatal(err)
	}
	if len(r.in.toChief) != slackChiefPerHour+1 || r.in.toChief[slackChiefPerHour] != "later" {
		t.Fatalf("an hour later: %d %q", len(r.in.toChief), r.in.toChief[len(r.in.toChief)-1])
	}
}
