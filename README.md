# heronite-xbox

Extensión de tienda **Microsoft / Xbox** para [Heronite](https://github.com/RafaelGoulartB/Heronite):
cuenta Microsoft, biblioteca de Xbox/Game Pass y Minecraft, sin duplicar los
juegos que ya vienen de Steam, Epic o GOG.

- El paquete de la extensión está en [`xbox-store/`](xbox-store/).
- Instrucciones, configuración de Entra y limitaciones:
  [`xbox-store/README.md`](xbox-store/README.md).
- El plan de trabajo: [`PLAN.md`](PLAN.md).
- La investigación de la Fase 0 (esquema real de `store.sync`, `auth.oauth` y
  lanzamiento): [`docs/FASE-0-HALLAZGOS.md`](docs/FASE-0-HALLAZGOS.md).

En Heronite 2.1.0 el plan de instalación de una extensión se guarda pero todavía
no se ejecuta: los juegos de Xbox añadidos son informativos y Minecraft: Java
Edition se abre con su lanzador si configuras su ruta. Los detalles están en el
README de la extensión.

```sh
heronite-rs ext check xbox-store
heronite-rs --ext-dev xbox-store
heronite-rs ext pack xbox-store dist
```

## Pruebas

El banco de pruebas simula las llamadas del host (`ctx.call`) y las respuestas
de Microsoft, Xbox y Minecraft: no necesita cuenta ni red. Requiere Node 18 o
posterior y solo usa la biblioteca estándar.

```sh
node tests/test.mjs   # o: npm test
```

Cubre la sincronización, la deduplicación con Steam/Epic/GOG, la insignia
"Xbox", los juegos ocultos, los alias de Minecraft, el lanzador de Java
Edition, el historial vacío, el cambio de cuenta, `openStore` y el cierre de
sesión.

Licencia GPL-3.0. No afiliada a Microsoft.
