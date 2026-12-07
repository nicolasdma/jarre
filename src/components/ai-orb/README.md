# ai-orb

La bola líquida que es la cara de la IA en una conversación por voz. Un núcleo sin framework (`core/`, WebGL2 crudo, sin dependencias) y un wrapper de React encima.

## Núcleo (cualquier página: HTML, el panel, otra app)

```ts
import { mountVoiceOrb, createAnalyserLevels, createStreamAnalyser } from './core';

const orb = mountVoiceOrb(document.getElementById('orb')!, {
  state: 'idle',                       // 'idle' | 'listening' | 'thinking' | 'speaking'
  levels: createAnalyserLevels({
    input: () => micAnalyser,           // tu voz (un AnalyserNode, o null)
    output: () => aiAnalyser,           // la voz de la IA (getter: puede cambiar o cerrarse)
  }),
  layout: { radius: 0.32, x: 0.5, y: 0.5 }, // radio en fracción del lado corto; centro en fracción del contenedor
});

orb.setState('speaking');
orb.stats();          // renderer, ms por cuadro, resolución
orb.destroy();
```

- El contenedor tiene que tener tamaño (por ejemplo `position: fixed; inset: 0`); el orbe pinta todo su fondo.
- Para el micrófono, sin abrir otra captura: `const { analyser, dispose } = createStreamAnalyser(stream)` sobre el `MediaStream` que ya tenés.
- `levels` también puede ser tu propia función `(out) => { out.input = …; out.output = …; out.low = out.mid = out.high = … }`, todo 0..1.
- Opciones: `palette` (colores en hex), `maxPixelRatio` (1,5), `minRenderScale` (0,55), `reducedMotion` (`'auto'` lee `prefers-reduced-motion`), `forceFallback` (el orbe en CSS).
- Sin WebGL2 cae solo al orbe de degradados en CSS. Se pausa con la pestaña oculta o el contenedor fuera de pantalla.

Un archivo suelto para una página sin bundler:

```
npx esbuild src/components/ai-orb/core/index.ts --bundle --format=esm --minify --outfile=/ruta/destino/voice-orb.js
```

y en la página `<script type="module">import { mountVoiceOrb } from './voice-orb.js'; …</script>`.

## React

```tsx
import { VoiceOrb, useVoiceOrbLevels } from '@/components/ai-orb';

const levels = useVoiceOrbLevels(session.stream, session.getPlaybackAnalyser);
<VoiceOrb state={session.tutorState} levels={levels} />
```

En Jarre las conversaciones usan `VoiceStage` (`src/components/voice/voice-stage.tsx`): el orbe a pantalla completa y abajo el estado, la última línea y el botón de terminar, dentro de las safe areas.

## Verlo

`npm run dev` y `http://localhost:3000/dev/orb-preview` (solo en desarrollo): tocar para activar el audio de muestra (voz sintética, sin red), botones por estado, `?auto=1` recorre los cuatro, `?reduced=1`, `?fallback=1`, "mic real" y "audio como IA" (un archivo propio como voz de la IA).

Investigación y medición: `docs/research/2026-12-07-orbe-de-voz.md`.
