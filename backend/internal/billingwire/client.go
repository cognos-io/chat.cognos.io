// Package billingwire handles the shared transport and exact EUR representation.
package billingwire

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

var ErrProvider = errors.New("billing provider unavailable or response invalid")

type Client struct{ Base, Key string }

var transport = &http.Client{Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// Never propagate bodies, URLs, headers or network errors containing payer details.
func (c Client) Call(ctx context.Context, path, key string, in, out any) error {
	method := http.MethodGet
	var body io.Reader
	if in != nil {
		raw, err := json.Marshal(in)
		if err != nil {
			return ErrProvider
		}
		body = bytes.NewReader(raw)
		method = http.MethodPost
	}
	req, err := http.NewRequestWithContext(ctx, method, c.Base+path, body)
	if err != nil {
		return ErrProvider
	}
	req.Header.Set("Authorization", "Bearer "+c.Key)
	req.Header.Set("Content-Type", "application/json")
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	res, err := transport.Do(req)
	if err != nil {
		return ErrProvider
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return ErrProvider
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, 2<<20))
	if err != nil || len(data) >= 2<<20 || json.Unmarshal(data, out) != nil {
		return ErrProvider
	}
	return nil
}

func Decimal(cents int64) string { return fmt.Sprintf("%d.%02d", cents/100, cents%100) }
func Cents(v string) (int64, error) {
	a, b, dot := strings.Cut(v, ".")
	if a == "" || len(b) > 2 || dot && b == "" || strings.Trim(a+b, "0123456789") != "" {
		return 0, ErrProvider
	}
	n, err := strconv.ParseInt(a+(b + "00")[:2], 10, 64)
	if err != nil {
		return 0, ErrProvider
	}
	return n, nil
}
