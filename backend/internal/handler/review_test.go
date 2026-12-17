package handler

import (
	"github.com/cognos-io/chat.cognos.io/backend/internal/gateway"
	"testing"
)

func TestReviewCoversFinalRequest(t *testing.T) {
	key := make([]byte, 32)
	d := decision{Account: "a", Organisation: "o", Project: "p", Conversation: "c", Route: "r", Revision: 2, Review: true}
	r := completeRequest{Messages: []completionMessage{{Role: "user", Content: "synthetic"}}}
	g := gateway.CompleteRequest{ProviderID: "direct", Messages: []gateway.Message{{Role: "system", Content: "prepared"}}}
	initial := reviewTag(key, d, r, g, false)
	for _, change := range []func(*decision){
		func(p *decision) { p.Account = "b" }, func(p *decision) { p.Organisation = "other" }, func(p *decision) { p.Project = "" }, func(p *decision) { p.Conversation = "" }, func(p *decision) { p.Route = "other" }, func(p *decision) { p.Revision++ },
	} {
		v := d
		change(&v)
		if reviewTag(key, v, r, g, false) == initial {
			t.Error("scope change accepted")
		}
	}
	if reviewTag(key, d, r, g, true) == initial {
		t.Error("regeneration accepted")
	}
	for _, change := range []func(*gateway.CompleteRequest){
		func(p *gateway.CompleteRequest) { p.Messages = nil }, func(p *gateway.CompleteRequest) { p.ProviderID = "changed" }, func(p *gateway.CompleteRequest) { p.WebSearch = true },
	} {
		v := g
		change(&v)
		if reviewTag(key, d, r, v, false) == initial {
			t.Error("gateway request change accepted")
		}
	}
	r.ContextSummary = "changed"
	if reviewTag(key, d, r, g, false) == initial {
		t.Error("context change accepted")
	}
}
