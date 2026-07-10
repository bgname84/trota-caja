# Trota · Control de Caja

App sencilla de flujo de caja para la cafetería **Trota** (trota.mx): saldo anterior, ingresos, egresos y reporte mensual. Funciona online con usuario y contraseña (los socios comparten la misma caja desde cualquier dispositivo).

## Uso diario

- **Entrar** — correo y contraseña de un usuario autorizado. La sesión se queda iniciada en el dispositivo; **Salir** está arriba a la derecha.
- **+ Ingreso / − Egreso** — registra un movimiento con fecha, categoría, monto y concepto opcional.
  - Ingresos: Aportaciones, Ventas, Eventos, Otro
  - Egresos: Propinas, Insumos, Impuestos, Gastos de local, Otros
- **Saldo anterior** — se calcula solo (saldo inicial + meses previos). Se ajusta con el lápiz ✎ de la tarjeta: escribes cuál debe ser el saldo anterior del mes visible y todo se recalcula.
- **‹ ›** — navega entre meses. **Tocar un movimiento** lo edita; la ✕ lo elimina.
- **⬇ Excel (CSV)** — descarga el reporte mensual (resumen por categoría + movimientos). **🖨 Imprimir / PDF** — el mismo reporte en versión imprimible.
- **Respaldar datos** (footer) descarga un .json con todo; **Restaurar respaldo** lo vuelve a cargar (reemplaza todo, pide confirmación).

## Configuración inicial (una sola vez)

La app usa el proyecto de Supabase ya existente (el mismo del Fantasy F1; los datos van en tablas separadas `trota_*`).

1. **Base de datos**: en [supabase.com](https://supabase.com) abre el proyecto → **SQL Editor** → pega el contenido completo de `setup.sql`, **cambia el correo de ejemplo de la sección 1 por el tuyo** (en minúsculas) → **Run**. (Es seguro correrlo de nuevo si hace falta.)
2. **Cerrar el registro público** (obligatorio): **Authentication → Sign In / Providers → Email** → desactiva **"Allow new users to sign up"**. Así nadie puede crearse cuentas por su lado; los usuarios los creas tú a mano.
3. **Usuarios**: en **Authentication → Users → Add user → Create new user**, crea cada usuario con su correo y contraseña (marca *Auto Confirm User*). Además, el correo debe estar en la tabla `trota_usuarios`: `insert into trota_usuarios (email) values ('correo@ejemplo.com');` en el SQL Editor (siempre en minúsculas).
4. Listo: abre la app publicada y entra.

> **Seguridad**: aunque el repo y la "anon key" son públicos, las políticas RLS de `setup.sql` hacen que solo los correos de `trota_usuarios` puedan leer o escribir la caja. No agregues correos reales a `setup.sql` dentro del repo: hazlo directo en el SQL Editor.

## Modo local (sin internet / sin contraseña)

Abrir `index.html?local` (o dejar `SUPABASE_URL` vacío en `config.js`) guarda los datos solo en el navegador del dispositivo, como la primera versión. Al volver a entrar en modo online, la app ofrece importar esos movimientos.

## Archivos

```
index.html   ← la app (imágenes y tipografía incrustadas)
app.js       ← lógica (local + online)
config.js    ← URL y anon key de Supabase
setup.sql    ← tablas y seguridad (RLS) — correr en Supabase
assets/      ← originales de logo y fotos (trota.mx)
```
