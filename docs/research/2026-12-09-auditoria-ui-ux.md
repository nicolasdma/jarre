# Jarre · auditoría de UI y UX, y lo que se arregló

2026-12-09 · mirada de quien abre Jarre por primera vez · cambios chicos, uno por commit, sin tocar la identidad.

## Reglas con las que se juzgó

1. La identidad no se toca: la paleta y los tokens `j-*`, las etiquetas en mono mayúscula, la letra del cuerpo, la escala de espacios, los bordes.
2. Simplificar nunca es esconder. El rediseño del 2026-11-18 ("tres paradas") se revirtió porque escondía la lectura, los quizzes en línea y los modos de frase. Acá no se sacó ni se movió de lugar nada de lo que una lección ofrece: lectura, quizzes, preguntas abiertas, los cinco modos de práctica, tutor de voz, evaluación, simulacro con su reporte, repaso y las pestañas de currículas.
3. Todo lo de una lección sigue en `/learn/<id>`, con un solo índice.
4. Cada cambio es aditivo o de texto, reversible con un `git revert` de su commit.

## Cómo se miró

- `next dev` en el puerto 3017 contra el backend local del arnés e2e (`npm run e2e:up`, Convex anónimo en 3230, usuario de prueba, las lecciones reales sembradas con `scripts/seed-lesson.ts`). No se tocó producción ni los datos del dueño.
- Lecciones: `3y-health-ia` (entrevista: 9 secciones, 81 respuestas, simulacro), `3y-health-tecnica-v2` (con coding en vivo) y `3y-health`.
- Capturas con Playwright a 1440x900 (`-d`) y 390x844 (`-m`): antes en `.tmp/ui-review/antes/`, después en `.tmp/ui-review/despues/`, con el mismo nombre de archivo.
- Carga de la máquina alrededor de 25 durante las capturas: no se opina de velocidad.

### Lo que no se pudo ver, y cómo se juzgó

- **Las currículas IA, Viajes, Aventura y ANAM con contenido**: el backend local solo tiene Entrevistas. Se vieron vacías y se leyó el código de la biblioteca (`src/app/library/`).
- **Un capítulo hecho a mano** (DDIA y los demás de `src/app/learn/[resourceId]/*.tsx`): no están en el backend local. El cambio del primer paso se escribió para que ahí solo agregue la lista de pasos debajo de su introducción propia; falta mirarlo con datos reales.
- **Mi sistema**: el grafo 3D no abre en Chromium sin GPU (error de WebGL del navegador de prueba, no de la app). Sin opinión.
- **Sesiones de voz, simulacro en curso y su reporte**: no se abrieron (necesitan micrófono y escriben). El reporte se leyó en `src/components/practice/interview-report.tsx`: ya está en castellano claro (Bien, Faltó, Mejor así, Para sumar) y no se tocó.
- **El repaso con una tarjeta abierta**: se leyó `src/app/review/review-session.tsx`.

## Hallazgos por pantalla

Impacto: **alto** frena a quien llega, **medio** lo hace dudar, **bajo** es pulido. Estado: hecho (con su commit) o no hecho (con el porqué).

### Lección · primer paso (Activar)

| # | Impacto | Qué no se entiende y por qué | Arreglo | Regla que respeta | Estado |
|---|---|---|---|---|---|
| 1 | Alto | La lección abría en una pantalla vacía: un botón "Aprender" bajo "Siguiente paso". El resumen de la lección y la línea por sección estaban guardados (`resource_bodies.activate_data`) y nada los leía. Capturas `antes/02-learn-ia-*.png`. | El primer paso muestra el título, el resumen, las secciones (cada una abre esa sección y marca ✓ al leerla, con "0 de 9 secciones leídas") y los pasos en orden. | Aditivo: el índice, los pasos y el botón "Aprender" siguen igual. | Hecho · `3a361e8` |
| 2 | Alto | Seis pasos con nombres que no dicen qué se hace (Activar, Aprender, Practicar, Tutor de voz, Evaluar, Entrevista): tres suenan a "practicar hablando". | En ese mismo primer paso, cada paso tiene una línea llana de qué se hace ahí, su número, su ✓ si ya se visitó y el avance (0/81). Cada fila abre el paso. | No se renombró ningún paso ni se cambió el orden. | Hecho · `3a361e8` |
| 3 | Bajo | "Activar" es jerga de pedagogía. | No se renombró: el paso ahora se explica solo ("De qué trata la lección y cómo está armada"). Renombrarlo es decisión del dueño. | Identidad y nombres del dueño. | No hecho, a propósito |

### Lección · índice en el celular

| # | Impacto | Qué no se entiende | Arreglo | Regla | Estado |
|---|---|---|---|---|---|
| 4 | Medio | En el celular los pasos y las secciones viven detrás de tres rayitas sin palabra, con nombre accesible en inglés ("Table of contents"). Captura `antes/10-ia-learn-top-m.png`. | El botón lleva la palabra "Pasos" en la mono de siempre; el panel se titula "Pasos y secciones"; cerrar dice "Cerrar". | Mismo botón, mismo lugar, misma letra. | Hecho · `521ac0b` |
| 5 | Bajo | En el celular la cabecera no muestra el título de la lección. | No hecho: no entra en 390 px junto a "Volver a la Biblioteca", "Modo feed" y "Pasos" sin achicar algo. El título ahora está en el primer paso. | Espacios. | No hecho |

### Lección · Aprender

| # | Impacto | Qué no se entiende | Arreglo | Estado |
|---|---|---|---|---|
| 6 | Medio | "Antes de leer" pide contestar algo que todavía no se leyó. Explica el porqué en una línea y tiene "Ir al contenido", así que no frena. | Nada: funciona y el dueño lo usa. | No hecho, a propósito |
| 7 | Bajo | "Verifica tu comprensión", "Antes del quiz" y "Comprueba tu comprensión" se parecen. | No hecho: unificar nombres toca los quizzes en línea, que es justo lo que el rediseño revertido rompió. Proponerlo aparte, de a un nombre. | No hecho |

### Lección · Practicar

| # | Impacto | Qué no se entiende | Arreglo | Regla | Estado |
|---|---|---|---|---|---|
| 8 | Alto | Escuchar, Copiar y Repetir abrían sobre sus controles sin una sola instrucción (en Repetir: Hablar, Guardar mi toma, Mostrar pronunciación). Capturas `antes/14-ia-practice-repeat-*.png`. | Bajo las pestañas, una línea: "Paso 3 de 5", qué pide el modo abierto y cuándo se aprueba. Los umbrales se leen de `drill-progress.ts`, no están copiados. | Todos los modos y controles donde estaban. | Hecho · `bc8415e` |
| 9 | Medio | Cinco pestañas con el mismo peso y sin orden visible. | El "Paso N de 5" de esa misma línea da el orden sin obligarlo. | No se guía ni se bloquea nada. | Hecho · mismo commit |
| 10 | Medio | "0/81 completas" no dice qué hace completa a una respuesta. | La introducción lo dice: queda completa al aprobar todos sus modos (el ✓ de cada pestaña). | Solo texto. | Hecho · mismo commit |
| 11 | Medio | El botón del final ("Simulacro de entrevista") salta Tutor de voz y Evaluar, que son los pasos siguientes en el índice. | No hecho: en una lección de entrevista ir de practicar al simulacro puede ser lo que el dueño quiere. Si no lo es, alcanza con sumar un link secundario "o seguí con el tutor de voz". | Decisión del dueño. | No hecho |
| 12 | Bajo | El texto en inglés muestra las barras " / " que separan frases. | No hecho: marcan los cortes de "Frase por frase" y pueden ser a propósito. Preguntar antes de tocarlo. | No sacar lo que funciona. | No hecho |
| 13 | Bajo | Jerga suelta: "Loop", la ★ sin leyenda visible (tiene tooltip "Con grabación lista"), "Voz del navegador". | No hecho: pulido. | | No hecho |

### Lección · Tutor de voz y Evaluar

| # | Impacto | Qué no se entiende | Arreglo | Estado |
|---|---|---|---|---|
| 14 | Medio | El castellano de las dos pantallas no tenía tildes ("Maximo", "practica", "evaluacion", "Puntuacion", "Que repasar") y mezclaba tú y vos. Capturas `antes/17-*.png`, `antes/18-*.png`. | Tildes y voseo, como el resto de la app. | Hecho · `d5cf761` |
| 15 | Medio | "Necesitas >=70% para avanzar a la evaluacion": un candado que no existe (Evaluar se abre desde el índice). | Dice lo que es: con 70 % o más estás listo para Evaluar. | Hecho · mismo commit |
| 16 | Medio | "Mentor hablando" en el paso que se llama Tutor de voz; "Retroalimentacion", "Consolidacion", "Desglose por dimension". | "Tutor hablando", "Comentarios", "Para afianzar", "Detalle por aspecto". | Hecho · mismo commit |
| 17 | Medio | Evaluar no decía para qué sirve ni que deja puntaje ("conversacion tecnica"). | Lo dice en su introducción. | Hecho · mismo commit |
| 18 | Bajo | Ninguna de las dos pantallas dice en qué idioma se habla. | No hecho: depende de la lección y no hay un dato único de dónde leerlo. | No hecho |
| 19 | Bajo | Evaluar muestra el micrófono y, más abajo, "Último paso · Simulacro" en el mismo naranja. | No hecho: el segundo está bajo una línea y rotulado "Último paso". | No hecho |

### Lección · Entrevista (simulacro)

Clara: título, qué va a pasar, cómo es la llamada, quién entrevista, profundidad con una línea por nivel, un solo botón. Sin cambios. El reporte, leído en el código, también.

### Biblioteca

| # | Impacto | Qué no se entiende | Arreglo | Regla | Estado |
|---|---|---|---|---|---|
| 20 | Alto | El botón lleno de cada tarjeta decía "Evaluar" y abría la lección. Quien llega piensa que lo van a evaluar antes de estudiar. Captura `antes/21-lib-entrevistas-*.png`. | Dice "Estudiar". | Mismo botón, mismo estilo. | Hecho · `0b5be7d` |
| 21 | Alto | "Repasar" abría un quiz corto y se confundía con "Repaso" del menú (otra cosa). "Abrir" abría la fuente en otra pestaña. | "Quiz" y "Ver fuente", cada uno con tooltip. | Mismos botones y orden. | Hecho · `0b5be7d` |
| 22 | Medio | La etiqueta mostraba la clave guardada en inglés ("ARTICLE"), también en lecciones escritas para el estudiante. "Generado", "Desbloqueado", "Mastered / Progress / Learning". | Tipo traducido; una lección con práctica es "Lección"; "Lista para estudiar", "Disponible", "Dominado / En progreso / Aprendiendo". | Solo texto. | Hecho · `0b5be7d` |
| 23 | Medio | Una currícula sin lecciones mostraba tres ceros y la página en blanco. | Un recuadro punteado (el mismo de una fase vacía) que lo dice y manda a las pestañas. | Estado vacío, aditivo. | Hecho · `b87d5fd` |
| 24 | Medio | La tarjeta no muestra por dónde va el estudiante (qué paso, cuántas secciones). | No hecho: la lectura de la biblioteca no trae el avance de cada lección; sumarlo es un cambio de datos, no de pantalla. Es el siguiente paso que más rinde. | | No hecho |
| 25 | Bajo | "Mi sistema" en el menú no dice qué es. | No hecho: no se pudo ver la pantalla. | | No hecho |

Lo decidido por el dueño se respetó: pestañas ordenadas por la última currícula usada, el panel "Entrada unificada" detrás de `NEXT_PUBLIC_UNIFIED_INTAKE`, ANAM.

### Repaso

| # | Impacto | Qué no se entiende | Arreglo | Estado |
|---|---|---|---|---|
| 26 | Medio | Sobre el título decía "FSRS" (el nombre del algoritmo) y debajo "Combate el olvido con repetición espaciada". | "Memoria" y qué es la página: preguntas cortas de lo ya estudiado. | Hecho · `c9d6e33` |
| 27 | Medio | Dos botones llenos ("Confirmar" de la predicción y "Comenzar repaso"): la predicción parecía un paso obligatorio. | La predicción dice "opcional" y su botón va con borde. | Hecho · mismo commit |
| 28 | Medio | Las tarjetas del repaso rápido (`/review/quick`, `src/components/review/card-*.tsx`) están enteras en inglés: "Again / Hard / Good / Easy", "Tap to reveal", "True / False", "Check". | No hecho: esos componentes no reciben el idioma; hay que pasarlo por el router de tarjetas y siete archivos. Cambio mecánico, para un commit propio. | No hecho |

## Qué mirar

Abrir `/learn/3y-health-ia?step=activate` (escritorio y celular): el resumen, las nueve secciones con su línea y los seis pasos explicados; tocar una sección abre esa sección en Aprender. Después `?step=practice&mode=repeat`: la línea bajo las pestañas. Después `/library?track=entrevistas`: los botones de las tarjetas.

El resumen del primer paso necesita que el backend de Convex tenga el cambio de `content.lesson` (el campo `activate`). Con un backend anterior la pantalla muestra todo menos el resumen y las líneas por sección: no se rompe.
