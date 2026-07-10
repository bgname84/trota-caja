# Trota · Control de Caja

App sencilla de flujo de caja para la cafetería **Trota** (trota.mx): saldo anterior, ingresos, egresos y reporte mensual. Online con usuario y contraseña; todos los usuarios comparten la misma caja desde cualquier dispositivo.

**App:** https://bgname84.github.io/trota-caja/

## Uso diario

- **Entrar** — con tu usuario (p. ej. `trota`) y contraseña. No hace falta escribir el correo completo: `trota` equivale a `trota@trota.mx`. La sesión queda iniciada; **Salir** está arriba a la derecha.
- **+ Ingreso / − Egreso** — registra un movimiento con fecha, categoría, monto y concepto opcional.
  - Ingresos: Aportaciones, Ventas, Eventos, Otro
  - Egresos: Propinas, Insumos, Impuestos, Gastos de local, Otros
- **Saldo anterior** — se calcula solo (saldo inicial + meses previos). Se ajusta con el lápiz ✎ de la tarjeta.
- **‹ ›** — navega entre meses. **Tocar un movimiento** lo edita; la ✕ lo elimina.
- **⬇ Excel (CSV)** — descarga el reporte mensual (resumen por categoría + movimientos). **🖨 Imprimir / PDF** — el mismo reporte imprimible.
- **Usuarios** (footer) — agrega o quita usuarios de la caja sin salir de la app: escribes el usuario (corto o correo) y su contraseña. Quitar a alguien le corta el acceso al instante (su cuenta queda sin poder ver nada). No puedes quitarte a ti mismo; si alguna vez todos quedan fuera, se arregla en el SQL Editor de Supabase (`insert into trota_usuarios (email) values ('usuario@trota.mx');`).
- **Respaldar / Restaurar** (footer) — descarga o recupera un respaldo .json completo (restaurar reemplaza todo, con confirmación, y es todo-o-nada).

## Configuración inicial (una sola vez, en Supabase)

La app usa el proyecto de Supabase ya existente (el mismo del Fantasy F1; los datos van en tablas separadas `trota_*`).

1. **SQL Editor** → pega el contenido completo de `setup.sql` → **Run**.
2. **SQL Editor** → pega y corre `crear-usuario.sql` (archivo local, no está en el repo porque contiene la contraseña) → crea el usuario inicial `trota`.
3. **Authentication → Sign In / Providers → Email** → desactiva **"Confirm email"** (y deja *Allow new users to sign up* activado). Esto permite que los usuarios que agregues desde la app entren de inmediato, sin correo de confirmación.

> **Seguridad**: el repo y la "anon key" son públicos por diseño; la protección real son las políticas RLS de `setup.sql`. Solo los correos de la tabla `trota_usuarios` pueden ver o tocar la caja: si un extraño crea una cuenta por su lado, no ve nada. Las contraseñas se pueden cambiar en Authentication → Users del dashboard.

## Modo local (sin internet / sin contraseña)

Abrir `index.html?local` guarda los datos solo en ese navegador. Al volver a entrar online, la app ofrece subir esos movimientos.

## Archivos

```
index.html         ← la app (imágenes y tipografía incrustadas)
app.js             ← lógica (local + online + usuarios)
config.js          ← URL y anon key de Supabase
supabase.min.js    ← supabase-js 2.110.2 autohospedado
setup.sql          ← tablas y seguridad (RLS) — correr en Supabase
crear-usuario.sql  ← usuario inicial (solo local, no va al repo)
assets/            ← originales de logo y fotos (trota.mx)
```
