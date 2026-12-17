package billing

import (
	"context"
	"encoding/json"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// The most recent paid upgrade contains the cumulative prorated allowance.
func (p *Payments) monthAllowance(s string, end, fallback int64) (int64, error) {
	var n int64
	err := p.app.DB().NewQuery(`SELECT COALESCE((SELECT json_extract(quote,'$.Allowance') FROM billing_orders WHERE subject={:s} AND kind='upgrade' AND state='paid' AND json_extract(quote,'$.Next')={:end} ORDER BY revision DESC LIMIT 1),{:fallback})`).Bind(dbx.Params{"s": s, "end": end, "fallback": fallback}).Row(&n)
	return n, err
}

// Carry only net excess from immutable, uniquely keyed closes in this term.
// Advancing the renewal (or ending the contract) retires those rows without
// a second mutable balance or a separate collection job.
func (p *Payments) deferred(c contract) (int64, error) {
	if c.Due == 0 {
		return 0, nil
	}
	var cents int64
	err := p.app.DB().NewQuery(`SELECT COALESCE(SUM(json_extract(quote,'$.DeferredCents')),0)
 FROM billing_orders WHERE subject={:s} AND kind='cycle' AND state='closed'
 AND period>{:start} AND period<{:due} AND json_extract(quote,'$.Renewal')={:renewal}`).Bind(dbx.Params{
		"s": c.Subject, "start": previousBoundary(c.Anchor, c.Renewal, 12), "due": c.Due, "renewal": c.Renewal,
	}).Row(&cents)
	return cents, err
}

const standaloneMinimumCents = 200

func deferExcess(due, renewal, excess int64) bool {
	return due < renewal && excess > 0 && excess < standaloneMinimumCents
}

// Snapshot applies the same partial-month allowance as collection to the UI.
func (p *Payments) Snapshot(subject string, a Amounts) (Amounts, error) {
	if p == nil || a.AllowanceCents == 0 {
		return a, nil
	}
	var end, renewal int64
	if err := p.app.DB().NewQuery("SELECT COALESCE(MAX(due),0),COALESCE(MAX(renewal),0) FROM billing_contracts WHERE subject={:s} AND mode={:m}").Bind(dbx.Params{"s": subject, "m": p.mode}).Row(&end, &renewal); err != nil {
		return a, err
	}
	if end == 0 || end <= p.now().Unix() {
		return a, nil
	}
	n, err := p.monthAllowance(subject, end, a.AllowanceCents)
	if err != nil {
		return a, err
	}
	a.AllowanceCents = n
	a.ExcessCents = max(a.UsedCents-n, 0)
	a.DueCents = a.ExcessCents
	if deferExcess(end, renewal, a.ExcessCents) {
		a.DueCents = 0
	}
	a.RemainingCents = max(n-a.UsedCents, 0)
	return a, nil
}

// Monthly close is independent of renewal. Always work from the original
// anchor, so February does not move a 31st-of-the-month subscription.
func nextStatement(c contract, t Terms, used, allowance, carried int64) StatementData {
	pilot := t.Pilot
	if c.Cancel == 0 && c.Due == c.Renewal {
		var renew bool
		t, renew = pilotRollover(c, t)
		if !renew {
			c.Cancel = 1
		}
	}
	d := StatementData{Terms: t, From: previousBoundary(c.Anchor, c.Due, 1), Renewal: c.Renewal, Mandate: c.Mandate}
	if pilot != nil && t.Pilot == nil {
		d.Conversion = pilot
	}
	d.Next = previousBoundary(c.Anchor, c.Due, -1)
	if c.Due == c.Renewal {
		if c.Cancel == 1 {
			d.Next = 0
		} else {
			d.Renewal = d.Next
			if t.Interval == "annual" {
				d.Renewal = previousBoundary(c.Anchor, c.Due, -12)
			}
			d.line(string(t.Plan)+"_"+t.Interval, t.fee())
		}
	}
	excess := max(used-allowance, 0)
	if deferExcess(c.Due, c.Renewal, excess) {
		d.DeferredCents = excess
	} else {
		d.line("usage", excess)
	}
	if c.Due == c.Renewal {
		d.line("deferred_usage", carried)
	}
	return d
}

func (p *Payments) close(ctx context.Context, c contract) error {
	var t Terms
	if json.Unmarshal([]byte(c.Terms), &t) != nil || t.fee() <= 0 {
		return ErrReview
	}
	// Once due, Reserve refuses new work. Wait for earlier calls to
	// settle before reading the closing month's ledger.
	var pending int
	if err := p.app.DB().NewQuery("SELECT count(*) FROM billing_holds WHERE subject={:s} AND period={:d} AND expires>{:now}").Bind(dbx.Params{"s": c.Subject, "d": c.Due, "now": p.now().Unix()}).Row(&pending); err != nil || pending != 0 {
		return err
	}
	micro, err := periodUsage(p.app, c)
	if err != nil {
		return err
	}
	allowance, err := p.monthAllowance(c.Subject, c.Due, t.allowance())
	if err != nil {
		return err
	}
	next, err := renewalTerms(p.app, c, t)
	if err != nil {
		return err
	}
	var carried int64
	if c.Due == c.Renewal {
		carried, err = p.deferred(c)
		if err != nil {
			return err
		}
	}
	d := nextStatement(c, next, CeilRappenFromMicro(micro), allowance, carried)
	if err := p.rate(ctx, &d); err != nil {
		return err
	}
	id, now := token(), p.now().Unix()
	state := "creating"
	if d.Gross == 0 {
		state = "closed"
	} else if valid, err := p.card.MandateValid(ctx, c.Customer, d.Mandate); err != nil {
		return ErrReview
	} else if !valid {
		state = "debt"
	}
	err = p.app.RunInTransaction(func(tx core.App) error {
		// Memberships may change while the tax quote is in flight.
		latest, err := renewalTerms(tx, c, t)
		if err != nil {
			return err
		}
		if latest.Seats != next.Seats {
			return ErrConflict
		}
		if err := checkCollection(tx, c.Subject, next.Seats); err != nil {
			return err
		}
		if err := exec(tx, `INSERT INTO billing_orders(id,subject,kind,state,created,started,revision,period,quote)
 SELECT {:id},subject,'cycle',{:st},{:now},{:now},revision,due,{:q} FROM billing_contracts WHERE subject={:s} AND revision={:r} AND due={:due}`,
			dbx.Params{"id": id, "s": c.Subject, "st": state, "now": now, "q": encode(d), "r": c.Revision, "due": c.Due}); err != nil {
			return err
		}
		if state == "closed" {
			c.Due = d.Next
			c.Renewal = d.Renewal
			return advance(tx, c, d.Terms)
		}
		if state == "debt" {
			if err := enqueue(tx, c.Subject, "debt", id, now); err != nil {
				return err
			}
			return failedCollection(tx, c, now)
		}
		return nil
	})
	if err != nil || state != "creating" {
		return err
	}
	_, err = p.create(ctx, id)
	return err
}

// Keep the persisted due date on the unpaid statement. Only the access
// window moves forward, so recovery cannot charge or reset a month twice.
func failedCollection(tx core.App, c contract, now int64) error {
	if c.Due < c.Renewal && now < c.Renewal {
		return nil
	}
	return suspend(tx, c.Subject)
}

func prepaidWindow(app core.App, c *contract, now int64) (bool, error) {
	if c.Due == 0 || c.Due > now || now >= c.Renewal {
		return false, nil
	}
	var debt int
	err := app.DB().NewQuery(`SELECT EXISTS(SELECT 1 FROM billing_orders WHERE subject={:s} AND period={:d}
 AND (state='debt' OR (kind='recovery' AND state IN ('creating','open'))) AND disputed=0)`).Bind(dbx.Params{"s": c.Subject, "d": c.Due}).Row(&debt)
	if err != nil || debt == 0 {
		return false, err
	}
	for i := 0; i < 12 && c.Due <= now; i++ {
		c.Due = previousBoundary(c.Anchor, c.Due, -1)
	}
	if c.Due <= now || c.Due > c.Renewal {
		return false, ErrReview
	}
	c.Cap = 0
	return true, nil
}

// An unpaid monthly excess never extends access past the annual expiry.
// Keep the original order available for recovery and for the next catch-up.
func (p *Payments) expirePrepaid(now int64) error {
	return p.app.RunInTransaction(func(tx core.App) error {
		var subjects []string
		if err := tx.DB().NewQuery(`SELECT c.subject FROM billing_contracts c
 JOIN billing_orders o ON o.subject=c.subject AND o.period=c.due
 WHERE c.mode={:m} AND c.due<c.renewal AND c.renewal<={:now}
 AND (o.state='debt' OR (o.kind='recovery' AND o.state IN ('open','creating','review')))
 AND (EXISTS(SELECT 1 FROM user_billing WHERE c.subject='account:'||user_id AND past_due=0)
 OR EXISTS(SELECT 1 FROM org_billing WHERE c.subject='org:'||organisation AND past_due=0))
 LIMIT 50`).Bind(dbx.Params{"m": p.mode, "now": now}).Column(&subjects); err != nil {
			return err
		}
		for _, s := range subjects {
			if err := suspend(tx, s); err != nil {
				return err
			}
		}
		return nil
	})
}

func (p *Payments) Interval() time.Duration {
	if p.card.Local() {
		return 5 * time.Second
	}
	return time.Minute
}

// Run is restartable. Uncertain requests retry with the original key inside
// the provider window. A known decline requires a new customer-authorised payment.
func (p *Payments) Run() error {
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Second)
	defer cancel()
	now := p.now().Unix()
	if err := p.expirePrepaid(now); err != nil {
		return ErrReview
	}
	var work []order
	err := p.app.DB().NewQuery(`SELECT o.* FROM billing_orders o JOIN billing_contracts c ON c.subject=o.subject WHERE c.mode={:mode} AND
 ((state='creating' AND started<={:old} AND ({:paused}=0 OR started<={:expired})) OR state='open' OR (state='paid' AND kind!='repair' AND (documents='[]' OR reported_refund>refunded OR checked<{:day})))
 ORDER BY checked,created LIMIT 50`).Bind(dbx.Params{"mode": p.mode, "old": now - 30, "paused": p.paused, "expired": now - creationWindow, "day": now - 86400}).All(&work)
	if err != nil {
		return ErrReview
	}
	var result error
	for _, o := range work {
		if ctx.Err() != nil {
			return ErrReview
		}
		// Rotate the batch even while the provider is unavailable.
		if err := exec(p.app, "UPDATE billing_orders SET checked={:now} WHERE id={:id}", dbx.Params{"now": now, "id": o.ID}); err != nil {
			return err
		}
		if o.State == "creating" && now-o.Started >= creationWindow {
			err = p.hold(o.ID)
		} else if o.State == "creating" {
			_, err = p.create(ctx, o.ID)
		} else {
			err = p.Reconcile(ctx, o.Payment.String)
		}
		if err != nil {
			result = ErrReview
		}
	}
	// Never issue a new debit or retry an ambiguous write during an operational pause.
	if p.paused {
		return p.completeRun(now, result)
	}
	if p.app.Settings().SMTP.Enabled && p.remindPilots(ctx, now) != nil {
		result = ErrReview
	}
	var due []contract
	err = p.app.DB().NewQuery(`SELECT * FROM billing_contracts c WHERE mode={:m} AND frozen=0 AND due>0 AND due<={:now} AND NOT EXISTS(
 SELECT 1 FROM billing_orders o WHERE o.subject=c.subject AND (o.state IN ('open','creating','review','debt') OR disputed>0))
 ORDER BY due LIMIT 50`).Bind(dbx.Params{"m": p.mode, "now": now}).All(&due)
	if err != nil {
		return ErrReview
	}
	for _, c := range due {
		if ctx.Err() != nil || p.close(ctx, c) != nil {
			result = ErrReview
		}
	}
	_, err = p.app.DB().NewQuery("DELETE FROM billing_orders WHERE state='quoted' AND created<{:cutoff}").Bind(dbx.Params{"cutoff": now - 600}).Execute()
	if err != nil {
		return ErrReview
	}
	return p.completeRun(now, result)
}

func (p *Payments) completeRun(now int64, result error) error {
	if _, err := p.app.DB().NewQuery("INSERT INTO billing_monitor(mode,completed) VALUES({:m},{:n}) ON CONFLICT(mode) DO UPDATE SET completed=MAX(completed,excluded.completed)").Bind(dbx.Params{"m": p.mode, "n": now}).Execute(); err != nil {
		return ErrReview
	}
	return result
}

// Recovery replaces a confirmed failed attempt. Repair is a zero-value card
// verification, never settlement of an unpaid balance.
func (p *Payments) Recover(ctx context.Context, s string, repair bool) (string, error) {
	if p.paused {
		return "", ErrPaused
	}
	c, err := p.contract(s)
	if err != nil || c.Due == 0 || repair && c.Due <= p.now().Unix() {
		return "", ErrConflict
	}
	var d StatementData
	id, kind, now := token(), "repair", p.now().Unix()
	var period any
	err = p.app.RunInTransaction(func(tx core.App) error {
		if repair {
			if json.Unmarshal([]byte(c.Terms), &d.Terms) != nil {
				return ErrReview
			}
		} else {
			var old order
			if err := tx.DB().NewQuery("SELECT * FROM billing_orders WHERE subject={:s} AND state='debt'").Bind(dbx.Params{"s": s}).One(&old); err != nil {
				return ErrConflict
			}
			if json.Unmarshal([]byte(old.Quote), &d) != nil {
				return ErrReview
			}
			kind = "recovery"
			period = old.Period.Int64
			d.Mandate = ""
			if err := exec(tx, "UPDATE billing_orders SET state='failed',period=NULL WHERE id={:id} AND state='debt'", dbx.Params{"id": old.ID}); err != nil {
				return err
			}
		}
		if err := checkCollection(tx, s, d.Terms.Seats); err != nil {
			return err
		}
		d.Terms.Consent = now
		return exec(tx, `INSERT INTO billing_orders(id,subject,kind,state,created,started,revision,period,quote) SELECT {:id},subject,{:k},'creating',{:now},{:now},revision,{:per},{:q} FROM billing_contracts WHERE subject={:s} AND revision={:rev}`, dbx.Params{"id": id, "k": kind, "now": now, "per": period, "q": encode(d), "s": s, "rev": c.Revision})
	})
	if err != nil {
		return "", err
	}
	return p.create(ctx, id)
}

func periodUsage(app core.App, c contract) (int64, error) {
	start := previousBoundary(c.Anchor, c.Due, 1)
	var micro int64
	err := app.DB().NewQuery(`SELECT COALESCE(SUM(user_cost_microrappen),0) FROM balance_transactions
 WHERE type='usage' AND currency='EUR' AND occurred_at>={:a} AND occurred_at<{:b} AND
 (({:org}=1 AND organisation={:id}) OR ({:org}=0 AND user_id={:id} AND organisation='' AND plan_type IN ('personal','pro')))`).Bind(dbx.Params{"org": isOrg(c.Subject), "id": subjectID(c.Subject), "a": time.Unix(start, 0).UTC().Format(pbDateLayout), "b": time.Unix(c.Due, 0).UTC().Format(pbDateLayout)}).Row(&micro)
	return micro, err
}
