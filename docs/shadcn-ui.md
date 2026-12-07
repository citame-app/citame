# shadcn/ui en la web

La web usa shadcn/ui en su variante Base UI (estilo `base-nova`), sobre Tailwind 4. Los componentes viven en `apps/web/src/components/ui` y son código propio: se adaptan a Citame en lugar de cambiar Citame para parecerse a shadcn.

## Colores

Los nombres de shadcn (`background`, `primary`, `popover`, `muted-foreground`, `destructive`, `input`...) apuntan a los tokens de Citame en `src/styles/app.css`. Así funcionan todos los temas y el modo oscuro sin variables nuevas.

Dos nombres chocan y se mantienen con el significado de Citame:

| Clase | En shadcn | En Citame |
| --- | --- | --- |
| `bg-accent` | fondo suave al pasar el ratón | color de marca |
| `text-muted` / `muted` | fondo apagado | texto secundario |

Para los fondos suaves de shadcn se usa `bg-sunken`.

## Añadir un componente

```sh
cd apps/web
bun run ui:add dropdown-menu
```

`scripts/ui-add.ts` ejecuta el CLI de shadcn y después:

- restaura las hojas de estilo, porque el CLI escribiría sus propios colores encima de los de Citame;
- no sobrescribe los componentes que ya existen;
- reescribe `bg-muted` y `bg-accent` a `bg-sunken`;
- apunta la importación de `cn` a `~/lib/cn`.

Revisa siempre el componente añadido. Los controles deben medir al menos 44 px (`min-h-11`), los textos deben estar traducidos con `t()` y el resultado debe superar las pruebas de contraste.

## Componentes propios

`Button`, `Badge`, `Tabs`, `Dialog` y `Sheet` siguen la estructura de shadcn (`cva`, `data-slot`, piezas como `DialogContent`), pero conservan su API y su aspecto. `Button` y `Badge` también aceptan los nombres de variante de shadcn (`default`, `outline`, `destructive`, `secondary`).

`cn` combina clases con `tailwind-merge`, así que una clase posterior sustituye a otra anterior del mismo tipo. Reconoce la escala tipográfica propia (`text-display`, `text-title`, `text-heading`) para no confundirla con colores.
