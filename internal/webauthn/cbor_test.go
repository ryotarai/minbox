package webauthn

import (
	"bytes"
	"encoding/binary"
	"runtime"
	"testing"
)

func TestDecodeCBOR(t *testing.T) {
	// RFC 8949 Appendix A vectors.
	cases := []struct {
		in   []byte
		want any
	}{
		{[]byte{0x00}, int64(0)},
		{[]byte{0x17}, int64(23)},
		{[]byte{0x18, 0x18}, int64(24)},
		{[]byte{0x19, 0x03, 0xe8}, int64(1000)},
		{[]byte{0x1a, 0x00, 0x0f, 0x42, 0x40}, int64(1000000)},
		{[]byte{0x20}, int64(-1)},
		{[]byte{0x38, 0x63}, int64(-100)},
		{[]byte{0x39, 0x01, 0x00}, int64(-257)},
		{[]byte{0xf4}, false},
		{[]byte{0xf5}, true},
		{[]byte{0xf6}, nil},
		{[]byte{0x64, 0x49, 0x45, 0x54, 0x46}, "IETF"},
	}
	for _, c := range cases {
		v, n, err := decodeCBOR(c.in)
		if err != nil || n != len(c.in) || v != c.want {
			t.Errorf("% x: %v %d %v, want %v", c.in, v, n, err, c.want)
		}
	}
	v, _, err := decodeCBOR([]byte{0x44, 1, 2, 3, 4})
	if err != nil || !bytes.Equal(v.([]byte), []byte{1, 2, 3, 4}) {
		t.Errorf("bytes: %v %v", v, err)
	}
	// {1: 2, 3: [4, 5]}
	v, _, err = decodeCBOR([]byte{0xa2, 0x01, 0x02, 0x03, 0x82, 0x04, 0x05})
	m, ok := v.(map[any]any)
	if err != nil || !ok || m[int64(1)] != int64(2) || len(m[int64(3)].([]any)) != 2 {
		t.Errorf("map: %v %v", v, err)
	}
	// Only the first item is read; the caller sees how far.
	_, n, err := decodeCBOR([]byte{0x01, 0x02})
	if err != nil || n != 1 {
		t.Errorf("first item: %d %v", n, err)
	}
}

func TestDecodeCBORRefusals(t *testing.T) {
	deep := bytes.Repeat([]byte{0x81}, maxDepth+2)
	deep = append(deep, 0x00)
	for name, in := range map[string][]byte{
		"empty":                  {},
		"truncated uint":         {0x19, 0x03},
		"truncated bytes":        {0x45, 1, 2},
		"huge bytes":             {0x5b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff},
		"huge array":             {0x9b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff},
		"huge map":               {0xbb, 0x7f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff},
		"indefinite bytes":       {0x5f, 0x41, 0x01, 0xff},
		"indefinite map":         {0xbf, 0x01, 0x02, 0xff},
		"reserved":               {0x1c},
		"array short":            {0x82, 0x01},
		"duplicate key":          {0xa2, 0x01, 0x02, 0x01, 0x03},
		"array key":              {0xa1, 0x80, 0x01},
		"uint beyond int64":      {0x1b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff},
		"negative beyond int64":  {0x3b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff},
		"nested too deep":        deep,
		"two-byte simple value":  {0xf8, 0x20},
		"break outside of items": {0xff},
	} {
		if v, _, err := decodeCBOR(in); err == nil {
			t.Errorf("%s: accepted (%v)", name, v)
		}
	}
}

// A few bytes may declare millions of items: nothing is allocated for them before they are read.
func TestDecodeCBORDeclaredLengthsAllocateNothing(t *testing.T) {
	const n = 3 << 20 // a 3 MB body
	var in []byte
	for i := 0; i < maxDepth; i++ {
		in = binary.BigEndian.AppendUint32(append(in, 0x9a), n) // an array of n items
	}
	in = append(in, 0xbf) // then an indefinite map: refused
	in = append(in, make([]byte, n)...)
	maps := append(binary.BigEndian.AppendUint32([]byte{0xba}, n/2), 0xbf)
	maps = append(maps, make([]byte, n)...)
	for name, b := range map[string][]byte{"arrays": in, "map": maps} {
		var before, after runtime.MemStats
		runtime.GC()
		runtime.ReadMemStats(&before)
		if _, _, err := decodeCBOR(b); err == nil {
			t.Fatalf("%s: accepted", name)
		}
		runtime.ReadMemStats(&after)
		if got := after.TotalAlloc - before.TotalAlloc; got > 64<<10 {
			t.Errorf("%s: %d bytes allocated", name, got)
		}
	}
}

func FuzzDecodeCBOR(f *testing.F) {
	f.Add([]byte{0xa2, 0x01, 0x02, 0x03, 0x82, 0x04, 0x05})
	f.Add([]byte{0x5b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff})
	f.Fuzz(func(t *testing.T, b []byte) {
		_, n, err := decodeCBOR(b)
		if err == nil && (n <= 0 || n > len(b)) {
			t.Fatalf("consumed %d of %d", n, len(b))
		}
		_, _ = ParseAuthData(b)
		_, _ = ParseCOSEKey(b)
	})
}
