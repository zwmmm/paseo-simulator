package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/DIYgod/pinky/internal/driver"
	"github.com/DIYgod/pinky/internal/driver/ios"
	"github.com/DIYgod/pinky/internal/screen"
)

func prepare(ctx context.Context, p *ios.Provider, id, connection string) error {
	p.Only = map[string]bool{id: true}
	if err := p.SetConnection(id, "coredevice"); err != nil {
		return err
	}
	if connection == "Wi-Fi" {
		// Only use an existing pairing. Provider.List with Wi-Fi enabled can change the phone's settings.
		p.SetWiFi(true)
		p.UseOverWiFi(id)
		return nil
	}
	for {
		phones, err := p.List(ctx)
		if err != nil || len(phones) != 1 || phones[0].ID != id {
			return errors.New("未找到所选 iPhone，请解锁、插线并刷新设备")
		}
		phone := phones[0]
		switch phone.Setup {
		case driver.SetupPreparing:
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(time.Second):
				continue
			}
		case driver.SetupDeveloperMode:
			return errors.New("请打开 iPhone 的开发者模式，重启并确认")
		case driver.SetupTrust, driver.SetupTrustRecord:
			return errors.New("请解锁 iPhone 并确认信任此电脑")
		case driver.SetupUnlock:
			return errors.New("请解锁 iPhone 后重试")
		case driver.SetupDiskImage, driver.SetupNoDiskImage, driver.SetupDiskImageRefused:
			return errors.New("无法挂载开发者映像，请安装并打开 Xcode 27 或更新版本后重试")
		}
		major, _, _ := strings.Cut(phone.OSVersion, ".")
		version, _ := strconv.Atoi(major)
		if phone.State != driver.StateOnline || version < 27 || phone.Backend != "coredevice" {
			return errors.New("请确认 iPhone 已解锁，系统为 iOS 27 及以上，且 Xcode 能识别设备")
		}
		return nil
	}
}

func packet(out io.Writer, header, data []byte) error {
	var size [4]byte
	binary.BigEndian.PutUint32(size[:], uint32(len(header)+len(data)))
	if _, err := out.Write(size[:]); err != nil {
		return err
	}
	if _, err := out.Write(header); err != nil {
		return err
	}
	_, err := out.Write(data)
	return err
}

// 5 carries a length-prefixed codec name and hvcC. 6 and 7 carry the display
// turn and unpadded panel size followed by a key or delta picture.
func videoPacket(out io.Writer, c *converter, p driver.Packet, w, h int) error {
	cfg, chunk, err := c.convert(p)
	if err != nil {
		return err
	}
	if cfg != nil {
		if err := packet(out, append([]byte{5, byte(len(cfg.Codec))}, cfg.Codec...), cfg.Description); err != nil {
			return err
		}
	}
	if len(chunk) == 0 {
		return nil
	}
	header := []byte{7, byte(p.Turn), 0, 0, 0, 0}
	if p.KeyFrame {
		header[0] = 6
	}
	binary.BigEndian.PutUint16(header[2:], uint16(w))
	binary.BigEndian.PutUint16(header[4:], uint16(h))
	return packet(out, header, chunk)
}

func point(x, y float64, w, h int) screen.Point {
	pixel := func(n float64, size int) int { return max(0, min(size-1, int(math.Round(n*float64(size))))) }
	return screen.Point{X: pixel(x, w), Y: pixel(y, h)}
}

type command struct {
	Type, Phase, Action, Key, Text string
	X, Y                           float64
	EndX, EndY, DurationMs         int
}

func visible(s *screen.Screen) (string, error) {
	if s.Locked {
		return "", errors.New("请先解锁 iPhone")
	}
	items := make([]map[string]any, 0)
	for _, e := range s.Elements {
		if e.Bounds.Empty() || e.Has(screen.StatePassword) || e.Has(screen.StateDisabled) || e.Has(screen.StateNotInScreenshot) {
			continue
		}
		center := e.Bounds.Center()
		if center.X < 0 || center.Y < 0 || center.X >= s.Width || center.Y >= s.Height {
			continue
		}
		label := []rune(e.Label)
		items = append(items, map[string]any{"role": e.Role, "label": string(label[:min(len(label), 160)]), "x": center.X, "y": center.Y})
		if len(items) == 120 {
			break
		}
	}
	data, err := json.Marshal(map[string]any{"width": s.Width, "height": s.Height, "elements": items})
	return string(data), err
}

func operate(ctx context.Context, d *ios.Device, s driver.ScreenSizer, c command) (string, error) {
	switch c.Type {
	case "touch":
		w, h := s.ScreenSize()
		return "", d.Touch(ctx, driver.TouchAction(c.Phase), point(c.X, c.Y, w, h))
	case "home":
		return "", d.Key(ctx, driver.KeyHome)
	}
	if locked, err := d.Locked(ctx); err != nil || locked {
		return "", errors.New("请解锁 iPhone 后重试")
	}
	start := screen.Point{X: int(c.X), Y: int(c.Y)}
	switch c.Action {
	case "observe":
		view, err := d.Observe(ctx, driver.ObserveOptions{})
		if err != nil {
			return "", err
		}
		return visible(view)
	case "tap":
		return "", d.Tap(ctx, start, driver.TapOptions{})
	case "swipe":
		if c.DurationMs == 0 {
			c.DurationMs = 320
		}
		return "", d.Swipe(ctx, start, screen.Point{X: c.EndX, Y: c.EndY}, time.Duration(c.DurationMs)*time.Millisecond)
	case "key":
		return "", d.Key(ctx, driver.Key(c.Key))
	case "type":
		return "", d.Type(ctx, c.Text, driver.TypeOptions{Append: true})
	}
	return "", errors.New("不支持此操作")
}

func controls(ctx context.Context, cancel context.CancelFunc, d *ios.Device, s driver.ScreenSizer) {
	defer cancel()
	input, output := json.NewDecoder(os.Stdin), json.NewEncoder(os.Stdout)
	for {
		var c command
		if input.Decode(&c) != nil || ctx.Err() != nil {
			return
		}
		step, stop := context.WithTimeout(ctx, 10*time.Second)
		result, err := operate(step, d, s, c)
		stop()
		if err != nil {
			result = "iPhone 无法执行此操作，请解锁后重试"
		}
		if output.Encode(map[string]any{"ok": err == nil, "text": result}) != nil {
			return
		}
	}
}

func run(ctx context.Context, id, connection string) error {
	p := ios.NewProvider()
	defer p.Close()
	setup, stop := context.WithTimeout(ctx, 40*time.Second)
	defer stop()
	if err := prepare(setup, p, id, connection); err != nil {
		return err
	}
	device, err := p.Open(setup, id)
	if err != nil {
		return errors.New("无法连接 iPhone。请用 USB 线连接并信任此电脑，在 Xcode 27 或更高版本中检查设备是否就绪")
	}
	defer device.Close()
	d, ok := device.(*ios.Device)
	if !ok {
		return errors.New("此 iPhone 不支持 CoreDevice")
	}
	stream, err := d.Stream(ctx, driver.StreamOptions{})
	if err != nil {
		return errors.New("无法获取 iPhone 画面，请结束通话或关闭使用相机、麦克风及投屏的应用后重试")
	}
	defer stream.Close()
	size, ok := stream.(driver.ScreenSizer)
	if !ok {
		return errors.New("不支持的 iPhone 视频格式")
	}
	video := os.NewFile(3, "video")
	if video == nil {
		return errors.New("缺少视频通道")
	}
	defer video.Close()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go controls(ctx, cancel, d, size)
	c := converter{codec: driver.HEVC}
	for {
		select {
		case <-ctx.Done():
			return nil
		case frame, ok := <-stream.Packets():
			if !ok {
				return errors.New("iPhone 画面已断开，请刷新后重新连接")
			}
			if stream.Codec() != driver.HEVC {
				return errors.New("不支持的 iPhone 视频格式")
			}
			w, h := size.ScreenSize()
			if err := videoPacket(video, &c, frame, w, h); err != nil {
				return err
			}
		}
	}
}

func main() {
	if len(os.Args) != 3 || os.Args[1] == "" || (os.Args[2] != "USB" && os.Args[2] != "Wi-Fi") {
		os.Exit(2)
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	if err := run(ctx, os.Args[1], os.Args[2]); err != nil && ctx.Err() == nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
