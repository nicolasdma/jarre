# Migración de datos: ensayo en seco contra producción (frente M)

Fecha: 2026-12-07 · Rama `convex-m` · Sin contenido de filas: solo conteos, tamaños, nombres de tabla y de campo.

## Qué se corrió

Solo lectura sobre Supabase de producción. Nada se escribió en Supabase ni en ningún Convex.

```
node --env-file=$HOME/Desktop/_projects/jarre/.env.local node_modules/.bin/tsx scripts/migrate/export.ts --out <carpeta fuera de todo repo>
node_modules/.bin/tsx scripts/migrate/import.ts --from <esa carpeta> --report <archivo.md>
```

`export.ts` leyó las 41 tablas vivas por PostgREST, los 2 usuarios de Auth (id, email, proveedores y fechas; sin hashes ni tokens) y bajó los 441 audios de `lesson-audio`. No leyó las 35 tablas muertas, ni `pipeline_jobs.stage_outputs` (el select nombra las columnas), ni el bucket `source-documents`. La carpeta quedó en el scratchpad de la sesión, fuera del repo; el agente no tuvo permiso para borrarla y la borra el dueño.

`import.ts` sin `--write` es el ensayo en seco: transforma cada fila, la valida contra el validador de su tabla en `convex/schema.ts` (`validate` de convex-helpers, la misma regla que aplica Convex al insertar) y contra los topes de valores de Convex, chequea cada clave foránea y arma los lotes. No toca la red.

Carga de la máquina al medir: load average 19. Los tiempos son orientativos.

## Resultado

**Problemas: ninguno.** Las 46 tablas de destino (41 copiadas, 5 derivadas) validan contra el esquema, ningún documento pasa el tope de 1 MiB, toda referencia apunta a una fila que existe, y las 417 `lesson_drills.audio_path` tienen su archivo.

| Tabla | Filas en Supabase | kB en Supabase | Documentos | kB | Mayor kB | Lotes |
|---|---:|---:|---:|---:|---:|---:|
| user_profiles | 1 | 0.5 | 2 | 1.1 | 0.6 | 1 |
| concepts | 691 | 403.7 | 691 | 393.1 | 2.2 | 4 |
| concept_prerequisites | 361 | 28.5 | 361 | 28.5 | 0.1 | 2 |
| resources | 350 | 1447 | 350 | 236.4 | 1.2 | 2 |
| resource_bodies | (derivada) |  | 350 | 1225.9 | 385.9 | 2 |
| resource_concepts | 1138 | 110.3 | 1138 | 110.3 | 0.1 | 6 |
| resource_sections | 475 | 3390.1 | 475 | 3386.5 | 163.4 | 3 |
| inline_quizzes | 982 | 838 | 982 | 864.5 | 1.9 | 5 |
| video_segments | 253 | 88.7 | 253 | 96.3 | 0.5 | 2 |
| lesson_drills | 788 | 1028.8 | 788 | 1019 | 5.4 | 4 |
| question_bank | 690 | 601.3 | 690 | 591 | 1.7 | 4 |
| concept_cards | 963 | 438.1 | 963 | 430.9 | 1.1 | 5 |
| projects | 11 | 10.1 | 11 | 10 | 1.4 | 1 |
| project_concepts | 40 | 2.7 | 40 | 2.7 | 0.1 | 1 |
| curriculum_phase_metadata | 31 | 33.5 | 31 | 33.1 | 2.1 | 1 |
| section_translations | 9 | 31.7 | 9 | 31.7 | 4.3 | 1 |
| resource_translations | 7 | 13.9 | 7 | 13.8 | 2.2 | 1 |
| quiz_translations | 27 | 21.7 | 27 | 21.6 | 1.1 | 1 |
| concept_progress | 255 | 82.5 | 255 | 79.1 | 0.3 | 2 |
| mastery_history | 25 | 7 | 25 | 6.8 | 0.3 | 1 |
| learn_progress | 52 | 86.1 | 52 | 85.5 | 10.6 | 1 |
| project_progress | 1 | 0.3 | 1 | 0.3 | 0.3 | 1 |
| exercise_results | 44 | 19.6 | 44 | 19.3 | 0.5 | 1 |
| xp_events | 172 | 36.8 | 172 | 35.5 | 0.2 | 1 |
| review_schedule | 792 | 461.7 | 792 | 445.3 | 0.6 | 4 |
| review_stats | (derivada) |  | 1 | 0.1 | 0.1 | 1 |
| evaluations | 13 | 4.6 | 13 | 4.4 | 0.4 | 1 |
| evaluation_questions | 7 | 1.9 | 7 | 1.9 | 0.3 | 1 |
| evaluation_responses | 7 | 13.4 | 7 | 13.3 | 2.2 | 1 |
| voice_sessions | 281 | 423 | 281 | 418.4 | 10.3 | 2 |
| voice_transcripts | 32559 | 7169.9 | 32559 | 6934 | 2.4 | 163 |
| voice_daily | (derivada) |  | 31 | 2.9 | 0.1 | 1 |
| learner_concept_memory | 11 | 16.6 | 11 | 16.5 | 2.8 | 1 |
| learner_evidence | 221 | 110.8 | 221 | 109.3 | 0.7 | 2 |
| section_annotations | 687 | 354 | 687 | 343.5 | 1.8 | 4 |
| resource_notes | 9 | 14.5 | 9 | 14.3 | 2.7 | 1 |
| user_resources | 30 | 630.4 | 30 | 86.6 | 29.5 | 1 |
| user_resource_bodies | (derivada) |  | 30 | 545.1 | 53.9 | 1 |
| user_resource_concepts | 189 | 90.3 | 189 | 88.9 | 0.7 | 1 |
| consumption_log | 28 | 15 | 28 | 14.7 | 0.7 | 1 |
| insight_suggestions | 0 | 0 | 0 | 0 | 0 | 0 |
| pipeline_jobs | 64 | 38.1 | 64 | 37.5 | 1.7 | 1 |
| token_usage | 791 | 142.2 | 791 | 136.1 | 0.2 | 4 |
| usage_daily | (derivada) |  | 110 | 11.9 | 0.1 | 1 |
| processed_stripe_events | 1 | 0.1 | 1 | 0.1 | 0.1 | 1 |
| processed_lemonsqueezy_events | 9 | 0.9 | 9 | 0.8 | 0.1 | 1 |
| **total** | | 17.8 MB | | 17.5 MB | | 247 |

Archivos: 441 en `lesson-audio`, 173,2 MiB (los 181,6 MB del plan son la misma cifra en MB decimales), el mayor de 1.803 kB.

Margen contra los topes de Convex, medido sobre todo el JSON exportado: anidamiento máximo 8 niveles (tope 16), array más largo 109 elementos (tope 8.192), objeto con más campos 33 (tope 1.024), 0 claves que empiecen con `$` o `_` dentro de un `jsonb`, 0 claves fuera de ASCII. El documento más grande es un `resource_bodies` de 385,9 kB (tope 1.024 kB): sin `resource_bodies` el recurso más pesado mide 1,2 kB.

Lo que la transformación cambió a propósito:

- 39.531 fechas perdieron los microsegundos al pasar a `toISOString()` (plan 3.6: fechas como texto ISO con milisegundos).
- 5 `pipeline_jobs` en `processing` pasan a `failed` (36 `completed`, 23 `failed` quedan como están).
- 1 perfil creado: el invitado tiene 2 usuarios en Auth contra 1 fila en `user_profiles`, y tiene datos propios (las filas de datos nombran 2 `user_id` distintos). Se crea con los valores de `handle_new_user` (`display_name` "User").
- Los dos perfiles llevan `email` en minúsculas sacado de `auth.users`. Los dos usuarios de Auth tienen email.

Tiempos: exportar 162 s (tablas 38 s, usuarios 0,6 s, audios 123 s); transformar y validar entre 2 y 9 s según la carga. La escritura no se midió: este frente no levanta backend ni escribe en ningún Convex (plan 5.1). Son 247 llamadas a `upsertBatch` y 441 subidas; se mide en el ensayo local de la integración.

## Lo que la medición cambió respecto del plan

1. **El orden de las transcripciones.** Al cortar a milisegundos, 327 líneas de `voice_transcripts` en 61 sesiones quedan con la misma hora que otra línea de su sesión, y 318 de esos grupos no tienen `client_seq`. Convex desempata un índice por `_creationTime`, o sea por orden de inserción, así que la importación inserta las transcripciones por sesión y por su microsegundo original, no por `id`. El orden de lectura por `by_session_time` queda igual que en Postgres (test en `tests/convex/migrate.test.ts`).
2. **`verify` compara todas las tablas fila por fila**, también `voice_transcripts`. El plan pedía conteo y hash para ahorrar lecturas; el volcado entero son 7 MB, menos del 1 % de lo incluido por mes.
3. **El ensayo en seco es lo que corre por defecto.** Escribir pide `--write` y `--url`, y `--cloud` si la URL no es de esta máquina (una corrida de ensayo no puede ir a la nube por un error de tipeo). El deployment de la landing se rechaza por nombre.
4. **`learner_evidence.id` es un número**, no texto como decía 3.3: así lo dejó el esquema de la fase 0. El mayor es 221; un valor fuera del rango seguro de enteros se reporta como error en vez de redondearse.
5. **Los audios los sube `convex/migrate.ts`** (`generateUploadUrl` y `recordAudio`), no `files.uploadAudio` del frente B, que todavía no existe. Las filas de `lesson_audio` son las del esquema (`path`, `storage_id`, `sha256` en hexadecimal, `bytes`, `content_type`, `created_at` del objeto en el bucket). `recordAudio` rechaza un archivo cuyo `sha256` guardado por Convex no coincide con el del export, y `verify` vuelve a mirar el `sha256` que Convex calculó sobre los bytes que recibió.
6. **Un cuerpo por recurso siempre** (`resource_bodies` 350, `user_resource_bodies` 30), aunque sus columnas sean nulas, para que el adaptador siempre encuentre uno.
7. **Los tests con convex-test están en `tests/convex/migrate.test.ts`**, no en `tests/migrate/`: el lint y el test de vigilancia solo dejan importar Convex desde `tests/convex/`. Es el `tests/convex/<dominio>.test.ts` que 5.3 le da a cada frente. `tests/migrate/` tiene los tests de la transformación y de la carpeta del export.
8. **`review_stats.updated_at`** es el `updated_at` más reciente de las filas de repaso del usuario, para que dos importaciones del mismo export den el mismo documento.

## Para los otros frentes (no es de este frente decidirlo)

- **`voice_daily.sessions` no es lo que cuenta hoy el tope diario de sesiones.** La importación lo calcula como `recordVoiceSeconds` de `convex/model/usage.ts`: solo sesiones con segundos (256 de 281; 2 tienen `duration_seconds` nulo). `src/lib/api/rate-limit.ts` cuenta hoy toda sesión empezada en las últimas 24 h. Si el frente H lee `voice_daily.sessions` para `JARRE_DAILY_VOICE_SESSIONS`, cambia el número.
- El invitado entra con `display_name` "User", como habría quedado con `handle_new_user`. `onSignIn` solo completa el nombre si es nulo.

## La secuencia del corte

Variables: `NEXT_PUBLIC_SUPABASE_URL` y `SUPABASE_SECRET_KEY` (leer Supabase) y la clave de administración del deployment de destino (escribir y verificar: `convex/migrate.ts` es interno y la clave de servicio no lo alcanza): `CONVEX_ADMIN_KEY` del backend local (`adminKey` de su `config.json`) o `CONVEX_DEPLOY_KEY` de producción, siempre por `--env-file`, nunca en la línea de comando. La carpeta del export va fuera de todo repo (el script lo exige), por ejemplo `$HOME/jarre-migracion/<fecha>`. `tsx` es `node_modules/.bin/tsx` en la carpeta de la rama de integración.

Antes del día (4.5):

```
# 1. Ensayo local (con el candado de trabajo pesado; backend local en otra terminal: npm run convex:local)
E=$HOME/jarre-migracion/ensayo-local
node --env-file=.env.local node_modules/.bin/tsx scripts/migrate/export.ts --out $E
node_modules/.bin/tsx scripts/migrate/import.ts --from $E --report $E/dryrun.md
node --env-file=<env con CONVEX_ADMIN_KEY del local> node_modules/.bin/tsx scripts/migrate/import.ts --from $E --write --url http://127.0.0.1:3220
node --env-file=<env con CONVEX_ADMIN_KEY del local> node_modules/.bin/tsx scripts/migrate/verify.ts --from $E --url http://127.0.0.1:3220
# repetir el import: tiene que decir 0 nuevos, 0 cambiados, 0 subidos

# 2. Ensayo en el Convex de producción, todavía sin tráfico
E=$HOME/jarre-migracion/ensayo-prod
node --env-file=.env.local node_modules/.bin/tsx scripts/migrate/export.ts --out $E
node --env-file=<env con CONVEX_DEPLOY_KEY de prod> node_modules/.bin/tsx scripts/migrate/import.ts --from $E --write --url https://<deployment>.convex.cloud --cloud
node --env-file=<env con CONVEX_DEPLOY_KEY de prod> node_modules/.bin/tsx scripts/migrate/verify.ts --from $E --url https://<deployment>.convex.cloud --cloud
```

El día (ventana de 1 hora, Jarre sin uso):

```
# 1. El dueño pone JARRE_MAINTENANCE=1 en Vercel.
# 2. Export nuevo
E=$HOME/jarre-migracion/corte
node --env-file=.env.local node_modules/.bin/tsx scripts/migrate/export.ts --out $E
# 3. En seco, después la escritura: solo cambia lo nuevo desde el ensayo; --prune borra lo que se borró en Supabase desde entonces
node_modules/.bin/tsx scripts/migrate/import.ts --from $E --report $E/dryrun.md
node --env-file=<env de prod> node_modules/.bin/tsx scripts/migrate/import.ts --from $E --write --prune --url https://<deployment>.convex.cloud --cloud
# 4. verify en verde (sale con código distinto de cero si algo no coincide)
node --env-file=<env de prod> node_modules/.bin/tsx scripts/migrate/verify.ts --from $E --url https://<deployment>.convex.cloud --cloud
# 5 a 8: fusionar y desplegar (el push es del dueño), entrar con Google, recorrido de 6.4, quitar el mantenimiento.
```

Si un paso se corta a la mitad, se vuelve a correr el mismo comando: cada fila se escribe por su clave y cada archivo se salta si su `sha256` ya está guardado. `--only <tabla,...>` (y `lesson_audio` para los archivos) repite solo una parte. La carpeta `$E` del corte se guarda con el archivo de Supabase (4.6).

## Lo que no se ejercitó

- La escritura contra un backend real de Convex (`HttpTarget`: `ConvexHttpClient` y la subida por URL). El mismo importador y el mismo verificador corren en los tests contra convex-test, que no aplica los topes de tamaño ni de tiempo (plan 6.1). El ensayo local de la integración es el que lo cierra.
- Cuánto tarda la escritura (247 lotes y 441 subidas).
