import { wallpaperSetting } from '@ema-agent/server/settings';
import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react';
import type { WallpaperSettings } from '@ema-agent/server/settings/wallpaper-setting.js';
import {
  DEFAULT_WALLPAPER_IMAGE_PARAMS,
} from '@ema-agent/server/settings/wallpaper-catalog.js';
import { settingsApi } from '../api/settings.js';
import { wallpaperApi } from '../api/wallpaper.js';
import { subscribeSystemEvent } from '../lib/events/system-event-dispatcher.js';
import { fetchServerObjectUrl } from '../api/server-file-url.js';
import { useServerStore } from '../stores/server.js';

interface WallpaperFrame {
  readonly id: number;
  readonly name: string;
  readonly url: string;
  readonly opacity: number;
  readonly blur: number;
  readonly outgoing: boolean;
}

export function WallpaperLayer(): JSX.Element {
  const serverReady = useServerStore(state => state.status.kind === 'ok');
  const [settings, setSettings] = useState<WallpaperSettings | null>(null);
  const [frames, setFrames] = useState<WallpaperFrame[]>([]);
  const framesRef = useRef<WallpaperFrame[]>([]);
  const nextFrameId = useRef(0);

  useEffect(() => {
    if (!serverReady) {
      return;
    }
    let disposed = false;
    let sequence = 0;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const retirementTimers = new Set<ReturnType<typeof setTimeout>>();

    function replaceFrames(next: WallpaperFrame[]): void {
      framesRef.current = next;
      setFrames(next);
    }

    function retireActiveFrames(): void {
      const active = framesRef.current.filter(frame => !frame.outgoing);
      if (active.length === 0) return;
      replaceFrames(framesRef.current.map(frame => frame.outgoing ? frame : { ...frame, outgoing: true }));
      for (const frame of active) {
        const timer = setTimeout(() => {
          retirementTimers.delete(timer);
          URL.revokeObjectURL(frame.url);
          replaceFrames(framesRef.current.filter(item => item.id !== frame.id));
        }, 340);
        retirementTimers.add(timer);
      }
    }

    function showImage(name: string, url: string | null, value: WallpaperSettings): void {
      retireActiveFrames();
      if (!url) return;
      const params = value.images[name] ?? DEFAULT_WALLPAPER_IMAGE_PARAMS;
      replaceFrames([
        ...framesRef.current,
        {
          id: ++nextFrameId.current,
          name,
          url,
          opacity: params.opacity,
          blur: params.blur,
          outgoing: false,
        },
      ]);
    }

    async function refresh(): Promise<void> {
      const currentSequence = ++sequence;
      try {
        const response = await settingsApi.getValue(wallpaperSetting);
        if (disposed || currentSequence !== sequence) return;
        let value = response.value;
        if (!value.enabled || !value.activeImage) {
          setSettings(value);
          retireActiveFrames();
          return;
        }
        if (framesRef.current.some(frame => !frame.outgoing && frame.name === value.activeImage)) {
          setSettings(value);
          return;
        }

        let url = await fetchServerObjectUrl(wallpaperApi.imagePath(value.activeImage));
        if (!url) {
          const catalog = await wallpaperApi.listImages();
          if (catalog.items.some(item => item.name === value.activeImage)) return;
          const nextName = catalog.items.find(item => item.name > value.activeImage)?.name
            ?? catalog.items[0]?.name
            ?? '';
          value = { ...value, activeImage: nextName };
          await settingsApi.putValue(wallpaperSetting, value);
          if (nextName) url = await fetchServerObjectUrl(wallpaperApi.imagePath(nextName));
        }
        if (url) {
          try {
            const image = new Image();
            image.src = url;
            await image.decode();
          } catch (error) {
            URL.revokeObjectURL(url);
            throw error;
          }
        }
        if (disposed || currentSequence !== sequence) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        setSettings(value);
        showImage(value.activeImage, url, value);
      } catch (error) {
        console.warn('[wallpaper] 加载窗口壁纸失败:', error);
      }
    }

    void refresh();
    const unsubscribe = subscribeSystemEvent(event => {
      if (event.type !== 'settings_changed') return;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => { void refresh(); }, 80);
    });
    return () => {
      disposed = true;
      sequence += 1;
      clearTimeout(refreshTimer);
      unsubscribe();
      for (const timer of retirementTimers) clearTimeout(timer);
      for (const frame of framesRef.current) URL.revokeObjectURL(frame.url);
      framesRef.current = [];
      setFrames([]);
    };
  }, [serverReady]);

  const hasImage = frames.length > 0;
  const materialMode = settings?.materialMode ?? 'translucent';

  // 当前窗口文档承载材质, body 下的 Portal 与主界面读取同一个窗口状态.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.materialWindow = 'main';
    root.dataset.windowMaterial = materialMode;
    root.dataset.windowWallpaper = String(hasImage);
    return () => {
      delete root.dataset.materialWindow;
      delete root.dataset.windowMaterial;
      delete root.dataset.windowWallpaper;
    };
  }, [materialMode, hasImage]);

  return (
    <div
      className="ema-wallpaper-layer pointer-events-none absolute inset-0 z-0 overflow-hidden"
      aria-hidden
    >
      {frames.map(frame => {
        const params = !frame.outgoing && frame.name === settings?.activeImage
          ? settings.images[frame.name] ?? DEFAULT_WALLPAPER_IMAGE_PARAMS
          : frame;
        return (
          <div
            key={frame.id}
            className="ema-wallpaper-frame absolute inset-0"
            data-state={frame.outgoing ? 'outgoing' : 'active'}
          >
            <img
              src={frame.url}
              alt=""
              className="absolute inset-0 h-full w-full object-cover"
              style={{
                opacity: params.opacity,
                filter: `blur(${params.blur}px)`,
                transform: `scale(${1 + params.blur / 100})`,
              }}
              draggable={false}
            />
          </div>
        );
      })}
    </div>
  );
}
