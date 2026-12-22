package main

import (
	"bytes"
	"encoding/binary"
	"testing"

	"github.com/DIYgod/pinky/internal/driver"
	"github.com/DIYgod/pinky/internal/screen"
)

func TestVisibleElements(t *testing.T) {
	s := &screen.Screen{Width: 800, Height: 600}
	for _, state := range []string{"", screen.StatePassword, screen.StateDisabled, screen.StateNotInScreenshot} {
		s.Elements = append(s.Elements, screen.Element{Label: "title" + state, Bounds: screen.Rect{X: 10, Y: 25, W: 10, H: 40}, States: []string{state}})
	}
	text, err := visible(s)
	if err != nil || !bytes.Contains([]byte(text), []byte("title")) || !bytes.Contains([]byte(text), []byte(`"y":45`)) || bytes.Count([]byte(text), []byte("title")) != 1 {
		t.Fatal(text, err)
	}
	s.Locked = true
	if text, err := visible(s); err == nil || text != "" {
		t.Fatal("locked screen exposed")
	}
}

func TestVideoPackets(t *testing.T) {
	var out bytes.Buffer
	c := converter{codec: driver.HEVC}
	p := driver.Packet{KeyFrame: true, Turn: 1, Data: annexB(unhex(t, hevcVPSHex), unhex(t, hevcSPSHex), unhex(t, hevcPPSHex), []byte{38, 1, 0xaa})}
	if err := videoPacket(&out, &c, p, 1080, 1920); err != nil {
		t.Fatal(err)
	}
	read := func() []byte {
		n := int(binary.BigEndian.Uint32(out.Next(4)))
		return out.Next(n)
	}
	config, frame := read(), read()
	if config[0] != 5 || !bytes.HasPrefix(config[2:], []byte("hvc1.")) || config[2+int(config[1])] != 1 {
		t.Fatal(config)
	}
	if !bytes.Equal(frame, []byte{6, 1, 4, 56, 7, 128, 0, 0, 0, 3, 38, 1, 0xaa}) || out.Len() != 0 {
		t.Fatal(frame)
	}
}

func TestTouchEdges(t *testing.T) {
	if point(1, 0, 1179, 2556) != (screen.Point{X: 1178, Y: 0}) {
		t.Fatal("edge out of bounds")
	}
	if point(.5, .25, 1080, 1920) != (screen.Point{X: 540, Y: 480}) {
		t.Fatal("scaled touch")
	}
}
