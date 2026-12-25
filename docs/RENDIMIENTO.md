# Rendimiento

Medido el 24 de diciembre de 2026 en un Mac con chip M4 y 16 GB, macOS 27.3 y Git 2.54.0, con el binario optimizado y la
ventana de verdad a 1440 × 900. Se repite con `pnpm perf resultados.md`, que crea el repositorio, compila y mide.

**El repositorio:** 100 009 commits, 200 referencias, 1000 archivos modificados y un cambio de 20 000 líneas.

| Medida | Mediana | Cada repetición (ms) |
|---|---|---|
| Arrancar con un perfil nuevo | **224 ms** | 766, 221, 213, 224, 226 |
| Arrancar otra vez | **222 ms** | 217, 222, 223, 221, 222 |
| Abrir el repositorio hasta ver el grafo | **100 ms** | 524, 100, 99, 100, 100 |
| Volver a su pestaña | **32 ms** | 29, 32, 32, 33, 32 |
| Saltar a una parte lejana del historial | **49 ms** | 58, 35, 49, 48, 49 |
| Buscar un texto en todos los mensajes | **415 ms** | 426, 424, 413, 415, 413 |
| Ver un archivo creado desde otro programa | **225 ms** | 610, 225, 223, 222, 226 |
| Abrir el cambio de 20 000 líneas | **73 ms** | una vez |

El primer valor de cada fila es el que se hace en frío. «En frío» quiere decir que la aplicación no lo había hecho; el equipo no
se reinició, así que el sistema podía tener archivos en memoria.

**Desplazarse.** Seis segundos bajando sin parar: 17 ms por cuadro (60 por segundo), 19 ms en el peor 5 % y 29 ms como máximo.
De 361 cuadros, ninguno pasó de 34 ms ni se quedó sin filas.

**Memoria**, contando la aplicación y sus tres procesos web: 97 MiB sin repositorio. Justo después de usarla sin parar, 513 MiB.
Tras recorrer los 100 000 commits y esperar dos segundos, 257 MiB: no crece con lo recorrido.

## Frente al motor de CodeFlow

El mismo repositorio de 98 789 commits, la misma versión de libgit2 y las mismas opciones de compilación. Se midió solo la
función que entrega 500 commits, `list_commits_page`, en una copia aislada de su código (`959bda6`). Mediana de siete:

| Página de 500 commits | CodeFlow | GitFlow |
|---|---|---|
| La primera, en frío | **366 ms** | 395 ms |
| La primera, otra vez | 366 ms | **3,4 ms** |
| Desde el commit 500 | 363 ms | **3,4 ms** |
| Desde el 50 000 | 364 ms | **3,5 ms** |
| Desde el 90 000 | 365 ms | **3,5 ms** |
| Tras ocultar una rama o mover una referencia | 366 ms | **49 ms** |

La primera vez GitFlow tarda un poco más: además de ordenar el historial, calcula el dibujo de las líneas, que CodeFlow deja para
la ventana. Después no vuelve a leer lo que ya leyó, porque un commit nunca cambia. El orden es idéntico al de
`git rev-list --date-order`, comprobado en los 98 789.

## Lo que no se midió

- Un arranque con el equipo recién encendido.
- Linux y Windows. Las cifras son de un solo Mac.
- Otros clientes de Git. No hay ninguna comparación con GitKraken ni se afirma nada sobre él.
