# Alvi San Fernando · registro de pruebas en terreno

Plantilla base: la ruta aún no está confirmada, así que se registra punto por punto, en el orden en que se prueba.

- `pruebas.html`: un solo archivo. Puntos (tablero, circuito, alimentador, zona…) → pruebas (valor, unidad, límite, resultado, fotos).
- Guarda en el teléfono (localStorage + IndexedDB). **Sin nube todavía**: exportar respaldo (menú ⋯) al terminar cada tramo.
- Claves propias de la obra (`pruebas2c_alvi-san-fernando_v1`), no choca con las otras obras.
- Tipos de prueba base: visual IEC 61439, continuidad PE, aislación, bucle, RCD, HV AC, tensión, termografía, otra. Se agregan más desde el menú.
- Límites por defecto editables por prueba. Ojo: el SAT usa aislación 500 kΩ y el alimentador AL-PDV 5 MΩ; confirmar cuál aplica.

## Publicar
Copiar esta carpeta a `public/terreno/alvi-san-fernando/` (ya está) y hacer commit en `main`. Link: `https://2c-inventario.vercel.app/terreno/alvi-san-fernando/pruebas.html?v=1`.
No requiere `OBRAS_TERRENO` ni Supabase mientras no tenga nube.

## Prueba de 2 min en el iPhone (antes de usarla en obra)
1. Abrir el link en Safari, crear un punto y una prueba con foto.
2. Recargar: el punto, la prueba y la foto siguen ahí; arriba «Guardado en este teléfono hh:mm ✓».
3. Menú → Respaldo completo: se descarga el JSON.
