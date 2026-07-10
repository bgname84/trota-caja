// ============================================================
//  CONFIGURACIÓN — Trota · Control de Caja
// ------------------------------------------------------------
//  MODO ONLINE (usuario y contraseña): con estos datos la app
//  pide iniciar sesión y guarda todo en Supabase. Requiere
//  haber corrido setup.sql en el SQL Editor del proyecto
//  (ver README). La "anon key" es pública por diseño: la
//  protección real son las políticas RLS de setup.sql.
//
//  MODO LOCAL (sin contraseña): deja SUPABASE_URL en "" y los
//  datos se guardan solo en el navegador del dispositivo.
//  También puedes abrir  index.html?local  para forzarlo.
// ============================================================
window.TROTA_CONFIG = {
  SUPABASE_URL: "https://uknphyocdhieuchefdro.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVrbnBoeW9jZGhpZXVjaGVmZHJvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI2NTExMTUsImV4cCI6MjA5ODIyNzExNX0.z2aikNZ_6LYhNR2BO99KvnvZipWmEcBXbODaYlV05Oo",
};
