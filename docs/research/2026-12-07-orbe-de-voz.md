# Orbe de voz: la identidad visual de la IA en una conversación

Fecha: 2026-12-07. Reemplaza las líneas de `voice-aura/` por un orbe a pantalla completa (`src/components/ai-orb/`, `src/components/voice/voice-stage.tsx`). Segunda vuelta el mismo día: el dueño juzgó la primera "muy feita" y pidió algo más elegante y minimalista, "digno de Vercel, basement.studio o Apple"; la referencia pasó a ser el orbe del modo de voz avanzado de ChatGPT.

Tercera vuelta, el mismo día: al dueño le gustó ("es exacto lo que te pedí") y pidió tres cosas: más movimiento, que reaccione al sonido de forma visible (que crezca y baje con la voz) y que deje de parecerse a ChatGPT ("hagámoslo más nuestro"). Lo que sigue describe el estado después de esa vuelta.

## Qué lo hace nuestro (el Sol, la variante por defecto)

- **Su sol**: el hero de su sitio es un sol naranja plano; el orbe es ese sol (`#ff7a3d`), no un cielo genérico. Los colores salen de los bloques de su sitio (`src/site/site.css` de avatar-landing: lima `#e3ff89`, durazno `#ffc0a5`, naranja `#ff7a3d`, violeta `#d59cff`).
- **Atardecer, no cielo diagonal**: nubes durazno en franjas horizontales que cruzan el sol de lado, como nubes de atardecer sobre un horizonte, y un violeta que sube desde el borde de abajo. El orbe de ChatGPT es un cielo de nubes en diagonal, de un tope pálido a un azul saturado: otra forma, otra paleta.
- **Una luz que orbita adentro**: un punto de luz crema, con una chispa de lima, da la vuelta despacio por dentro del sol (unos 26 s por vuelta en reposo, más rápido con la voz). Es el comportamiento propio en reposo.
- **Grano de película**: un grano fino (±2 %) solo sobre el sol, que le da textura de papel o de foto y lo separa de un degradé digital liso.

## Qué es "elegante" acá

- **Vercel**: casi negro y blanco, un solo acento, tipografía Geist chica y callada; nada compite con el contenido.
- **basement.studio**: WebGL de oficio, pero un solo efecto bien hecho y movimiento sutil, nunca varios a la vez.
- **Apple**: calidad de material y luz suave; los estados cambian por matices, no por saltos de color.
- **El orbe de ChatGPT (modo de voz avanzado)**: un círculo plano de borde nítido, sin halo ni brillo, sobre casi negro; adentro nubes suaves que derivan de un tope pálido a un fondo saturado en diagonal. Con la voz, las nubes corren y se aclaran y el círculo crece apenas. Captura del dueño y https://aiadvances.org/chatgpts-advanced-voice-mode-is-here-my-first-impressions-df92a1b36b52. Se toma el lenguaje, no su paleta: los colores son de Jarre.
- **Por lo tanto**: un objeto chico con aire alrededor (radio 0,30 del lado corto en el teléfono, 0,20 en el escritorio), un solo material, sin borde iridiscente ni halo ni cambios de tinte entre estados, degradados con dither, movimiento amortiguado, nunca nervioso (en la segunda vuelta el tamaño se movía unos pocos por ciento; en la tercera el dueño pidió que se vea crecer y bajar con la voz: ver "Movimiento y sonido").
- **Lo que se sacó de la primera vuelta**: el borde de película fina, el halo, la iridiscencia, el viraje teal/naranja por estado, el patadón por sílaba y el rebote del resorte.

## Qué hace el estado del arte (2025-2026)

- **LiveKit Agents UI** publica la receta de su visualizador por estados: en reposo intensidad 0,3 y velocidad 1; escuchando, pulso 0,5-0,8 a velocidad 2,5; pensando, pulso 0,25-0,5 a velocidad 4; hablando, intensidad 0,3 + 0,7 × volumen; FFT de 512 con suavizado 0,55, y los valores animados con resortes, no saltando. https://docs.livekit.io/frontends/agents-ui/audio-visualizer/custom/
- **Google, "Illustrating the Gemini app"**: los degradados son el lenguaje de la IA; se concentran cuando escucha y se difunden cuando piensa. https://design.google/library/gemini-ai-visual-design
- **Siri (Apple Intelligence)**: el brillo responde a la voz real, no a un pulso aleatorio. https://www.techradar.com/phones/ios/the-next-siri-will-make-it-look-like-youre-squishing-your-phone-and-other-secrets-of-apple-intelligence-you-may-have-missed (se toma solo eso: nada del look de Siri).
- **Orbes de voz en React** (Medium, 21st.dev): los mismos cuatro estados, el nivel con envolvente de ataque rápido y caída lenta. https://medium.com/@therealmilesjackson/building-a-voice-reactive-orb-in-react-audio-visualization-for-voice-assistants-2bee12797b93
- La técnica del orbe de ChatGPT no es pública: se reprodujo su lenguaje con ruido propio, no su código ni sus colores.

## Qué se construyó

- **WebGL2 crudo, un solo triángulo, todo en el fragment shader** (sin three.js). Tres "looks" con los mismos uniforms, el mismo ruido y el mismo acabado con dither triangular:
  - `sun`: el Sol, descripto arriba en "Qué lo hace nuestro".
  - `sky`: el círculo plano. Nubes de simplex 3D con *domain warping* suave que derivan sobre una pendiente diagonal pálida arriba y saturada abajo, una nube clara sobre la frontera entre masas; borde de 1,2 px con antialias y nada afuera.
  - `pearl`: una esfera mate de luz, monocroma, con un terminador ancho, un flujo leve bajo la superficie y un contraluz tenue en el borde en sombra.
- **Tres variantes** (`ORB_STYLES`, opción `style`): **A, Sol** (look `sun`, la de Jarre por defecto), **B, cielo ámbar** (look `sky`, la segunda vuelta: crema a naranja en diagonal), **C, perla** (look `pearl`, gris casi blanco sobre negro). El cielo marea salió del selector (su paleta, `TIDE_PALETTE`, sigue exportada).
- **Movimiento y sonido**: las nubes siempre se mueven (flujo base 0,6, casi el doble que en la segunda vuelta). El tamaño sigue solo la voz de la propia IA, nunca la del usuario (dueño, 2026-12-07: "reacciona a su propio sonido, no al mío"; el hook ya no toca el micrófono), con un pulso de ataque 0,05 s y caída 0,2 s, más un acento sobre su propia media lenta (0,7 s) para que las partes fuertes de una frase crezcan un poco más; todo va en un resorte amortiguado (k 140, c 18, ζ ≈ 0,76), así crece y vuelve suave, sin temblar. Entre frases baja apenas por debajo del reposo. Con esa voz también se aceleran las nubes y la luz que orbita, y el sol se aclara un 7 %. Escuchando no sigue a nadie: queda en su deriva tranquila, apenas más grande (+1,2 %) y un poco más vivo (nubes +25 %, la luz un tercio más rápida), igual hable o no el usuario. Pensando, el cielo gira lento y se achica apenas; en reposo respira (0,12 Hz, ~1,5 %). Los estados se funden (τ 0,6 s) y las fases se integran.
- **Pantalla**: Geist, todo chico y callado (estado en 13 px al 50 %, la última línea en 17 px, el botón de terminar de 48 px en vidrio, sin rojo), dentro de las safe areas.
- **Audio sin capturar dos veces**: el nivel del usuario sale de un analizador sobre el mismo `MediaStream` de la sesión; el de la IA, de un getter al analizador de reproducción.
- **Rendimiento**: DPR tope 1,5, resolución interna que baja sola (hasta 0,55) si los cuadros se atrasan, pausa con la pestaña oculta o fuera de pantalla, cero asignaciones por cuadro. `prefers-reduced-motion` frena todo a 0,15 y casi no escucha; sin WebGL2, un orbe en CSS del mismo look (el sol con franjas durazno, violeta abajo y la luz que orbita; el cielo con nubes de gradientes radiales; la perla radial).

## Medición (2026-12-07, tercera vuelta)

**El pulso sigue a la voz.** Con la voz sintética de la preview (`orb-pulse.mjs` en el scratchpad de la sesión: `stats()` cada 33 ms durante 6 s, Chromium headless con GPU, variante A):

| Estado | Escala | Correlación escala/nivel | Paso máximo por 33 ms |
|---|---|---|---|
| Hablando | 0,97 a 1,12 | 0,80 a 0,90 | 0,024 |
| Escuchando, con la voz de muestra del usuario sonando | 1,00 a 1,02 | sin reacción (nivel 0) | 0,0004 |
| Reposo | 0,985 a 1,011 | sin voz | 0,0006 |
| Hablando con reduced motion | 0,98 a 1,01 | 0,73 | 0,002 |

Cada frase de la IA sube el círculo a 1,07-1,12 y en la pausa vuelve a 0,96-0,99: se ve crecer y bajar con el habla. Escuchando, la voz de muestra del usuario suena y el orbe no se mueve con ella: `simulation.test.ts` lo cubre con "never follows the person". `tests` lo cubre con "pulses with the voice" en `simulation.test.ts`.

**Rendimiento.** `benchmark(60)` del controlador (un `readPixels` por cuadro, así el tiempo incluye la GPU), Chromium headless con ANGLE sobre Metal, MacBook Pro M1 Pro, load 4,1, estado hablando con la voz de muestra (`orb-shots.mjs`), una pestaña por vez:

| Variante | Escritorio 1440x900 (buffer 2160x1350) | Teléfono 390x844 (buffer 585x1266) |
|---|---|---|
| A · sol | 1,59 ms GPU · 0,078 ms CPU | 0,87 ms GPU · 0,055 ms CPU |
| B · cielo ámbar | 1,58 ms GPU · 0,061 ms CPU | 0,87 ms GPU · 0,058 ms CPU |
| C · perla | 1,34 ms GPU · 0,058 ms CPU | 0,71 ms GPU · 0,061 ms CPU |

p95 del intervalo 17,7 ms en todas: 60 fps sin bajar la resolución. No se midió en un iPhone real: el tope de DPR y la resolución adaptativa están para eso.
