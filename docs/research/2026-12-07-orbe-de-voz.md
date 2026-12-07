# Orbe de voz: la identidad visual de la IA en una conversación

Fecha: 2026-12-07. Reemplaza las líneas de `voice-aura/` por un orbe a pantalla completa (`src/components/ai-orb/`, `src/components/voice/voice-stage.tsx`). Segunda vuelta el mismo día: el dueño juzgó la primera "muy feita" y pidió algo más elegante y minimalista, "digno de Vercel, basement.studio o Apple"; la referencia pasó a ser el orbe del modo de voz avanzado de ChatGPT.

## Qué es "elegante" acá

- **Vercel**: casi negro y blanco, un solo acento, tipografía Geist chica y callada; nada compite con el contenido.
- **basement.studio**: WebGL de oficio, pero un solo efecto bien hecho y movimiento sutil, nunca varios a la vez.
- **Apple**: calidad de material y luz suave; los estados cambian por matices, no por saltos de color.
- **El orbe de ChatGPT (modo de voz avanzado)**: un círculo plano de borde nítido, sin halo ni brillo, sobre casi negro; adentro nubes suaves que derivan de un tope pálido a un fondo saturado en diagonal. Con la voz, las nubes corren y se aclaran y el círculo crece apenas. Captura del dueño y https://aiadvances.org/chatgpts-advanced-voice-mode-is-here-my-first-impressions-df92a1b36b52. Se toma el lenguaje, no su paleta: los colores son de Jarre.
- **Por lo tanto**: un objeto chico con aire alrededor (radio 0,30 del lado corto en el teléfono, 0,20 en el escritorio), un solo material, sin borde iridiscente ni halo ni cambios de tinte entre estados, degradados con dither, movimiento lento y amortiguado (el nivel sigue frases, no sílabas: ataque 0,09 s, caída 0,42 s, el tamaño se mueve unos pocos por ciento).
- **Lo que se sacó de la primera vuelta**: el borde de película fina, el halo, la iridiscencia, el viraje teal/naranja por estado, el patadón por sílaba y el rebote del resorte.

## Qué hace el estado del arte (2025-2026)

- **LiveKit Agents UI** publica la receta de su visualizador por estados: en reposo intensidad 0,3 y velocidad 1; escuchando, pulso 0,5-0,8 a velocidad 2,5; pensando, pulso 0,25-0,5 a velocidad 4; hablando, intensidad 0,3 + 0,7 × volumen; FFT de 512 con suavizado 0,55, y los valores animados con resortes, no saltando. https://docs.livekit.io/frontends/agents-ui/audio-visualizer/custom/
- **Google, "Illustrating the Gemini app"**: los degradados son el lenguaje de la IA; se concentran cuando escucha y se difunden cuando piensa. https://design.google/library/gemini-ai-visual-design
- **Siri (Apple Intelligence)**: el brillo responde a la voz real, no a un pulso aleatorio. https://www.techradar.com/phones/ios/the-next-siri-will-make-it-look-like-youre-squishing-your-phone-and-other-secrets-of-apple-intelligence-you-may-have-missed (se toma solo eso: nada del look de Siri).
- **Orbes de voz en React** (Medium, 21st.dev): los mismos cuatro estados, el nivel con envolvente de ataque rápido y caída lenta. https://medium.com/@therealmilesjackson/building-a-voice-reactive-orb-in-react-audio-visualization-for-voice-assistants-2bee12797b93
- La técnica del orbe de ChatGPT no es pública: se reprodujo su lenguaje con ruido propio, no su código ni sus colores.

## Qué se construyó

- **WebGL2 crudo, un solo triángulo, todo en el fragment shader** (sin three.js). Dos "looks" con los mismos uniforms, el mismo ruido y el mismo acabado con dither triangular:
  - `sky`: el círculo plano. Nubes de simplex 3D con *domain warping* suave que derivan sobre una pendiente diagonal pálida arriba y saturada abajo, una nube clara sobre la frontera entre masas; borde de 1,2 px con antialias y nada afuera.
  - `pearl`: una esfera mate de luz, monocroma, con un terminador ancho, un flujo leve bajo la superficie y un contraluz tenue en el borde en sombra.
- **Tres variantes** (`ORB_STYLES`, opción `style`): **A, cielo ámbar** (look `sky`, crema a naranja de Jarre, la principal), **B, cielo marea** (look `sky`, blanco a teal), **C, perla** (look `pearl`, gris casi blanco sobre negro).
- **Estados por matices**: reposo respira (0,12 Hz, ~1 %); escuchando y hablando, la voz de cada uno acelera las nubes, las aclara un 5 % y agranda el círculo unos pocos por ciento; pensando, el cielo gira lento y se achica apenas. Los estados se funden (τ 0,6 s), las fases se integran (un cambio de velocidad nunca salta), el tamaño va en un resorte sin rebote visible (ζ ≈ 0,75).
- **Pantalla**: Geist, todo chico y callado (estado en 13 px al 50 %, la última línea en 17 px, el botón de terminar de 48 px en vidrio, sin rojo), dentro de las safe areas.
- **Audio sin capturar dos veces**: el nivel del usuario sale de un analizador sobre el mismo `MediaStream` de la sesión; el de la IA, de un getter al analizador de reproducción.
- **Rendimiento**: DPR tope 1,5, resolución interna que baja sola (hasta 0,55) si los cuadros se atrasan, pausa con la pestaña oculta o fuera de pantalla, cero asignaciones por cuadro. `prefers-reduced-motion` frena todo a 0,15 y casi no escucha; sin WebGL2, un orbe en CSS del mismo look (degradado lineal con nubes de gradientes radiales, o la perla radial).

## Medición (2026-12-07, segunda vuelta)

`benchmark(60)` del controlador (un `readPixels` por cuadro, así el tiempo incluye la GPU), Chromium headless con ANGLE sobre Metal, MacBook Pro M1 Pro, load 3,4, estado hablando con la voz de muestra; script en el scratchpad de la sesión (`orb-shots.mjs`), una pestaña por vez:

| Variante | Escritorio 1440x900 (buffer 2160x1350) | Teléfono 390x844 (buffer 585x1266) |
|---|---|---|
| A · cielo ámbar | 1,67 ms GPU · 0,065 ms CPU | 0,87 ms GPU · 0,053 ms CPU |
| B · cielo marea | 1,62 ms GPU · 0,051 ms CPU | 0,88 ms GPU · 0,053 ms CPU |
| C · perla | 1,39 ms GPU · 0,071 ms CPU | 0,69 ms GPU · 0,059 ms CPU |

Intervalo medio 16,7 ms (p95 17,7) en todas: 60 fps sin bajar la resolución. No se midió en un iPhone real: el tope de DPR y la resolución adaptativa están para eso.
