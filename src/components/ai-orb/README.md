# ai-orb

El orbe que es la cara de la IA en una conversación por voz: un sol plano con nubes de atardecer que derivan y una luz que orbita adentro, que crece y baja con la voz. Un núcleo sin framework (`core/`, WebGL2 crudo, sin dependencias) y un wrapper de React encima.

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
- Opciones: `style` (`'a'` el Sol, la de Jarre; `'b'` cielo ámbar; `'c'` perla), o a mano `look` (`'sun'` el sol naranja con franjas de atardecer, luz que orbita y grano; `'sky'` el círculo plano con nubes en diagonal; `'pearl'` la esfera mate) y `palette` (colores en hex, encima de la del estilo); `maxPixelRatio` (1,5), `minRenderScale` (0,55), `reducedMotion` (`'auto'` lee `prefers-reduced-motion`), `forceFallback` (el orbe en CSS).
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

En Jarre las conversaciones usan `VoiceStage` (`src/components/voice/voice-stage.tsx`): el orbe en el centro de una pantalla casi negra, con aire alrededor, y abajo el estado, la última línea y el botón de terminar, dentro de las safe areas.

## Verlo

`npm run dev` y `http://localhost:3000/dev/orb-preview` (solo en desarrollo): `?v=a|b|c` elige la variante (también el selector de arriba), "Activar el audio de muestra" (voz sintética, sin red), los estados abajo, `?auto=1` recorre los cuatro, `?reduced=1`, `?fallback=1`, `?stats=1` (tiempos por cuadro), "Usar micrófono" y "Audio como IA" (un archivo propio como voz de la IA).

Investigación y medición: `docs/research/2026-12-07-orbe-de-voz.md`.
