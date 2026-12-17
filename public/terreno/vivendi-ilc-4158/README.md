# Vivendi · Isabel La Católica 4158 · fotos y croquis

Obra: **VIVENDI · ISABEL LA CATÓLICA 4158** (Las Condes). Cambio del tablero general por un tablero C25 normado, cambio del alimentador desde la primera caja, medición RPT y antecedentes para el TE1.

- `fotos.html`: checklist de fotos de 2C (misma base que `dpx3-420033`) con respaldo en la nube y equipo en vivo, más el **croquis de emplazamiento** (botón «Croquis»).
- No hay ruta de circuitos: la obra no tiene planos DWG. Las secciones siguen el orden del recorrido.

## Croquis de emplazamiento

- Dibujo por medidas, en metros: punto de inicio → largo (láser o huincha) → flecha de dirección. «Cerrar figura» muestra el error de cierre.
- Líneas: muro, deslinde, alimentador (con su largo total) y línea simple. Símbolos: poste, empalme, medidor, TG, TD, caja, SPT, cámara, enchufe, luminaria y acceso. Texto y norte.
- Fondo opcional para calcar (captura de mapa o croquis en papel), con escala calibrada por 2 puntos. Se guarda como foto del ítem «Fondo para calcar».
- Se guarda en el teléfono (localStorage verificado y copia en IndexedDB) y viaja en el estado de la checklist (`datos.croquis` y `respaldo.croquis` en `/api/terreno/estado`). Entre teléfonos gana el cambio más nuevo de cada elemento y los borrados viajan aparte (`del`).
- Exporta PNG, SVG y DXF (R12, ANSI_1252, en metros y en milímetros, por capas). Todo va en el ZIP, en la carpeta `00_Croquis`, y como sección de `datos_informe.json`.

## Acceso

El link lleva el código de obra (`#c=…`). El código **no va en este repositorio**: en `lib/terreno/obras.ts` solo está su SHA-256.

## Prueba de 2 min en el iPhone (antes de ir a la obra)

1. Abrir el link en Safari, tomar una foto de prueba y dibujar un tramo en «Croquis».
2. Recargar: la foto y el tramo siguen ahí. Arriba debe decir «☁ 1/1 fotos respaldadas · notas ✓», y en el croquis «☁ respaldado».
3. Abrir el mismo link en el otro teléfono: aparecen la foto (con la inicial) y el tramo.
4. Borrar la foto y el tramo de prueba.
