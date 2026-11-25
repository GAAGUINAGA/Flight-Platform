# ADR-M0-05 — Tokens de diseño de la web llevados a MAUI desde una sola fuente
- Estado: **Aceptado** (decisiones D4 y D10 del humano, 2026-11-24) · Fecha: 2026-11-24 · Fase/Tarea: M0 / diseño
## Contexto
`packages/design-tokens/src/tokens.ts` es la única fuente y genera `tokens.css`; `packages/brand` guarda la marca GabatAIR, fotos y créditos. La web no tiene modo oscuro.
## Decisión
Segunda salida del generador existente: `Tokens.xaml` (`ResourceDictionary`). Estilos escritos a mano **solo** con `StaticResource` a esos tokens. Pruebas: la salida generada coincide con la versionada (Jest) y un linter de XAML rechaza `#RRGGBB` y `FontSize` literales. *Inter* (OFL 1.1) en TTF estáticos junto a `OFL.txt`; iconos Lucide (ISC) como SVG con tinte por token; emoji de bandera; **solo tema claro**. Fotos: **CC BY-SA** (seis) y CC BY 2.0 (una), con pantalla de créditos generada desde `brand.config.ts` que indica **«modificada: redimensionada»**.
## Consecuencias
Cambiar la marca = editar `tokens.ts`/`brand.config.ts` y regenerar web y app. **Hallazgo aparte:** la web muestra los créditos pero no indica que las fotos fueron modificadas (H-2). Detalle: `docs/dev/movil-diseno.md` §3.5.
