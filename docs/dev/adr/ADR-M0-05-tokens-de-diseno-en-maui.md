# ADR-M0-05 — Tokens de diseño de la web llevados a MAUI desde una sola fuente
- Estado: **Propuesto** (a la espera de D4 y D10) · Fecha: 2026-11-24 · Fase/Tarea: M0 / diseño
## Contexto
`packages/design-tokens/src/tokens.ts` es la única fuente (colores, tipografía, espaciado, radios, sombras, tamaños) y genera `tokens.css`; `packages/brand` guarda la marca GabatAIR, las fotos y sus créditos. La web no tiene modo oscuro.
## Decisión (propuesta)
Agregar una segunda salida al generador existente: `Tokens.xaml` (`ResourceDictionary`). Los estilos se escriben a mano **solo** con `StaticResource` a esos tokens. Dos pruebas: la salida generada coincide con la versionada (Jest) y un linter de XAML rechaza `#RRGGBB` y `FontSize` literales. *Inter* (OFL 1.1) en TTF estáticos (Regular, Medium, SemiBold, Bold) junto a `OFL.txt`; iconos Lucide (ISC) como SVG con tinte por token; emoji de bandera en lugar de SVG; solo tema claro. Las fotos (mayoría CC BY-SA 3.0/4.0, una CC BY 2.0) se muestran con una pantalla de créditos generada desde `brand.config.ts`, indicando que fueron redimensionadas.
## Consecuencias
Cambiar la marca = editar `tokens.ts`/`brand.config.ts` y regenerar web y app. Un tema oscuro necesitaría paleta nueva y su comprobación de contraste. Detalle: `docs/dev/movil-diseno.md` §3.5.
