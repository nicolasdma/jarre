# Orbe de voz: la identidad visual de la IA en una conversación

Fecha: 2026-12-07. Reemplaza las líneas de `voice-aura/` por una bola líquida a pantalla completa (`src/components/ai-orb/`, `src/components/voice/voice-stage.tsx`).

## Qué hace el estado del arte (2025-2026)

- **LiveKit Agents UI** publica la receta de su visualizador por estados: en reposo intensidad 0,3 y velocidad 1; escuchando, pulso 0,5-0,8 a velocidad 2,5; pensando, pulso 0,25-0,5 a velocidad 4; hablando, intensidad 0,3 + 0,7 × volumen; FFT de 512 con suavizado 0,55, y los valores animados con resortes, no saltando. https://docs.livekit.io/frontends/agents-ui/audio-visualizer/custom/
- **Codrops (junio 2025)**: una esfera desplazada con ruido simplex y brillo de fresnel, el volumen de Web Audio empujando la amplitud. https://tympanus.net/codrops/2025/06/18/coding-a-3d-audio-visualizer-with-three-js-gsap-web-audio-api/
- **Foro de three.js** (metal líquido que reacciona al audio): desplazar sobre la normal con ruido y escalar por banda de frecuencia; el ruido directo por frecuencia queda nervioso, hay que suavizarlo. https://discourse.threejs.org/t/i-am-stuck-building-a-liquid-metal-audio-visualizer-can-you-help-me-out/69144
- **Google, "Illustrating the Gemini app"**: los degradados son el lenguaje de la IA; se concentran cuando escucha y se difunden cuando piensa, y ondulan con la voz. https://design.google/library/gemini-ai-visual-design · el rediseño de 2026: https://9to5google.com/2026/01/17/gemini-gradient-design/
- **Siri (Apple Intelligence)**: el brillo responde a la voz real, no a un pulso aleatorio; eso es lo que lo hace sentirse vivo. https://www.techradar.com/phones/ios/the-next-siri-will-make-it-look-like-youre-squishing-your-phone-and-other-secrets-of-apple-intelligence-you-may-have-missed
- **Orbes de voz en React** (Medium, 21st.dev): los mismos cuatro estados (reposo, escucha, piensa, habla), el nivel con envolvente de ataque rápido y caída lenta. https://medium.com/@therealmilesjackson/building-a-voice-reactive-orb-in-react-audio-visualization-for-voice-assistants-2bee12797b93 · https://21st.dev/@aqualang89/components/voice-orb/speaking-state
- La técnica del modo voz de ChatGPT no es pública: se toma la idea (una forma líquida que respira y habla), nunca su look ni sus colores.

## Qué se adoptó y por qué

- **WebGL2 crudo, un solo triángulo y todo en el fragment shader** (sin three.js): ruido simplex 3D sobre una esfera analítica, con *domain warping* para que se lea como tinta que se pliega adentro de un volumen; borde de película fina (fresnel) para el vidrio; halo que crece con la energía. Sin `atan`, así no hay costura en el borde; dither triangular contra el banding en los degradados oscuros.
- **Los estados de LiveKit, adaptados**: cada estado escucha su propia voz (escucha → el micrófono, habla → la voz de la IA, piensa → nada, un remolino interior). Los estados se funden (τ 0,4 s), las fases se integran (un cambio de velocidad nunca salta) y el tamaño va en un resorte con un leve rebote líquido. Las sílabas patean (inicio sobre la envolvente lenta), así se ve hablar, no solo "más grande".
- **Paleta propia de Jarre**: teal profundo y el naranja de acento (`#f6833b`), con iridiscencia violeta solo en el borde. Escuchando tira a teal, hablando a naranja.
- **Audio sin capturar dos veces**: el nivel del usuario sale de un analizador sobre el mismo `MediaStream` que ya abrió la sesión; el de la IA, de un getter al analizador de reproducción (el contexto se crea y se cierra durante la llamada, un valor leído en el render queda viejo).
- **Rendimiento**: DPR tope 1,5, resolución interna que baja sola (hasta 0,55) si los cuadros se atrasan respecto del mejor intervalo del propio display, pausa con la pestaña oculta o fuera de pantalla, cero asignaciones por cuadro. `prefers-reduced-motion` frena todo a 0,15 y casi no escucha; sin WebGL2, un orbe de degradados en CSS.

## Medición (2026-12-07)

`benchmark(60)` del controlador (un `readPixels` por cuadro, así el tiempo incluye la GPU), Chromium headless con ANGLE sobre Metal, MacBook Pro M1 Pro, load ~19; script en el scratchpad de la sesión (`orb-shots.mjs`), una pestaña por vez:

| Pantalla | Buffer | ms por cuadro (GPU) | CPU por cuadro |
|---|---|---|---|
| Escritorio 1440x900 @2x | 2160x1350 (DPR 1,5) | 1,9 a 2,3 | 0,05 a 0,07 ms |
| Teléfono 390x844 @3x | 585x1266 (DPR 1,5) | 1,5 a 3,0 | 0,05 a 0,06 ms |

Intervalo medio 16,7 ms (p95 17,7) en todos los estados: 60 fps sin bajar la resolución. No se midió en un iPhone real: el tope de DPR y la resolución adaptativa están para eso.
