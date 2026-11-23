package webauthn

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
)

// A minimal CBOR (RFC 8949) decoder: what WebAuthn's attestation object, COSE
// keys and authenticator extensions use. Definite lengths only (CTAP2 encodes
// canonically), nesting at most maxDepth, no tags beyond skipping them, and
// floats only to skip over. Values decode to:
//
//	unsigned / negative integer  int64 (out of range: an error)
//	byte string                  []byte
//	text string                  string
//	array                        []any
//	map                          map[any]any (keys int64 or string; others refused)
//	false / true / null          bool / bool / nil
//	float                        float64 (half and single read as 0: never used here)

const maxDepth = 16

// maxPrealloc: a declared length is only an upper bound until the items are
// read (a few bytes can declare millions): room for more grows as they come.
const maxPrealloc = 32

var errCBOR = errors.New("cbor: malformed")

type cborDecoder struct {
	b   []byte
	pos int
}

// decodeCBOR reads one item from b and answers it with the number of bytes it took.
func decodeCBOR(b []byte) (any, int, error) {
	d := &cborDecoder{b: b}
	v, err := d.item(0)
	if err != nil {
		return nil, 0, err
	}
	return v, d.pos, nil
}

func (d *cborDecoder) need(n uint64) error {
	if n > uint64(len(d.b)-d.pos) {
		return fmt.Errorf("%w: truncated", errCBOR)
	}
	return nil
}

// head reads an item's major type and its argument.
func (d *cborDecoder) head() (major byte, info byte, arg uint64, err error) {
	if err := d.need(1); err != nil {
		return 0, 0, 0, err
	}
	ib := d.b[d.pos]
	d.pos++
	major, info = ib>>5, ib&0x1f
	switch {
	case info < 24:
		arg = uint64(info)
	case info == 24:
		if err := d.need(1); err != nil {
			return 0, 0, 0, err
		}
		arg = uint64(d.b[d.pos])
		d.pos++
	case info == 25:
		if err := d.need(2); err != nil {
			return 0, 0, 0, err
		}
		arg = uint64(binary.BigEndian.Uint16(d.b[d.pos:]))
		d.pos += 2
	case info == 26:
		if err := d.need(4); err != nil {
			return 0, 0, 0, err
		}
		arg = uint64(binary.BigEndian.Uint32(d.b[d.pos:]))
		d.pos += 4
	case info == 27:
		if err := d.need(8); err != nil {
			return 0, 0, 0, err
		}
		arg = binary.BigEndian.Uint64(d.b[d.pos:])
		d.pos += 8
	default: // 28-30 reserved, 31 indefinite length
		return 0, 0, 0, fmt.Errorf("%w: indefinite or reserved length", errCBOR)
	}
	return major, info, arg, nil
}

func (d *cborDecoder) item(depth int) (any, error) {
	if depth > maxDepth {
		return nil, fmt.Errorf("%w: nested too deep", errCBOR)
	}
	major, info, arg, err := d.head()
	if err != nil {
		return nil, err
	}
	switch major {
	case 0:
		if arg > 1<<63-1 {
			return nil, fmt.Errorf("%w: integer out of range", errCBOR)
		}
		return int64(arg), nil
	case 1:
		if arg > 1<<63-1 {
			return nil, fmt.Errorf("%w: integer out of range", errCBOR)
		}
		return -1 - int64(arg), nil
	case 2, 3:
		if err := d.need(arg); err != nil {
			return nil, err
		}
		s := d.b[d.pos : d.pos+int(arg)]
		d.pos += int(arg)
		if major == 2 {
			return append([]byte(nil), s...), nil
		}
		return string(s), nil
	case 4:
		// Every item takes at least a byte: a count beyond what is left is malformed.
		if err := d.need(arg); err != nil {
			return nil, err
		}
		out := make([]any, 0, min(arg, maxPrealloc))
		for i := uint64(0); i < arg; i++ {
			v, err := d.item(depth + 1)
			if err != nil {
				return nil, err
			}
			out = append(out, v)
		}
		return out, nil
	case 5:
		if err := d.need(arg * 2); err != nil || arg > uint64(len(d.b)) {
			return nil, fmt.Errorf("%w: truncated", errCBOR)
		}
		out := make(map[any]any, min(arg, maxPrealloc))
		for i := uint64(0); i < arg; i++ {
			k, err := d.item(depth + 1)
			if err != nil {
				return nil, err
			}
			switch k.(type) {
			case int64, string:
			default:
				return nil, fmt.Errorf("%w: map key of an unsupported type", errCBOR)
			}
			if _, dup := out[k]; dup {
				return nil, fmt.Errorf("%w: duplicate map key", errCBOR)
			}
			v, err := d.item(depth + 1)
			if err != nil {
				return nil, err
			}
			out[k] = v
		}
		return out, nil
	case 6: // a tag: its content stands for it
		return d.item(depth + 1)
	default: // 7
		switch {
		case info == 20:
			return false, nil
		case info == 21:
			return true, nil
		case info == 22 || info == 23:
			return nil, nil
		case info == 25 || info == 26:
			return float64(0), nil
		case info == 27:
			return math.Float64frombits(arg), nil
		case info < 24:
			return nil, nil // an unassigned simple value
		}
		return nil, fmt.Errorf("%w: unsupported simple value", errCBOR)
	}
}
