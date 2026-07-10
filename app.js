(function(){
  'use strict';

  var CLAVE = 'trota-caja-v1';
  var CATS = {
    ingreso: ['Aportaciones','Ventas','Eventos','Otro'],
    egreso:  ['Propinas','Insumos','Impuestos','Gastos de local','Otros']
  };
  var MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  var MESES_CORTO = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
  var fmtMXN = new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'});

  // ---------- Modo: online (Supabase, con contraseña) o local (este navegador) ----------
  // Abrir con  index.html?local  fuerza el modo local aunque haya configuración.
  var CFG = window.TROTA_CONFIG || {};
  var modoOnline = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY) && !/[?&]local\b/.test(location.search);
  var sb = null;      // cliente supabase
  var sesion = null;  // sesión activa

  // los usuarios cortos (sin @) se convierten en usuario@trota.mx
  var DOMINIO_USUARIOS = 'trota.mx';
  function normalizarUsuario(v){
    v = String(v == null ? '' : v).trim().toLowerCase();
    if(v && v.indexOf('@') === -1) v += '@' + DOMINIO_USUARIOS;
    return v;
  }
  function nombreCorto(email){
    return email.slice(-(DOMINIO_USUARIOS.length + 1)) === '@' + DOMINIO_USUARIOS
      ? email.slice(0, email.length - DOMINIO_USUARIOS.length - 1)
      : email;
  }

  // ---------- Estado ----------
  var datos = { saldoInicial: 0, movimientos: [] };
  var hoy = fechaLocalISO(new Date());
  var vista = { y: +hoy.slice(0,4), m: +hoy.slice(5,7) }; // mes visible
  var formTipo = 'ingreso';
  var editandoId = null;

  var $ = function(id){ return document.getElementById(id); };

  // ---------- Validación y saneo ----------
  function esMovValido(m){
    return m && typeof m === 'object'
      && /^\d{4}-\d{2}-\d{2}$/.test(m.fecha || '')
      && (m.tipo === 'ingreso' || m.tipo === 'egreso')
      && typeof m.monto === 'number' && isFinite(m.monto) && m.monto > 0;
  }

  // Repara ids faltantes/duplicados y categorías fuera de catálogo (respaldos editados a mano)
  function sanear(lista){
    var vistos = {};
    return lista.filter(esMovValido).map(function(m){
      var mm = {
        id: m.id, fecha: m.fecha, tipo: m.tipo,
        categoria: String(m.categoria == null ? '' : m.categoria),
        concepto: String(m.concepto == null ? '' : m.concepto),
        monto: redondear(m.monto)
      };
      if(typeof mm.id !== 'string' || !mm.id || vistos[mm.id]) mm.id = nuevoId();
      vistos[mm.id] = 1;
      if(CATS[mm.tipo].indexOf(mm.categoria) === -1) mm.categoria = (mm.tipo === 'ingreso' ? 'Otro' : 'Otros');
      return mm;
    });
  }

  function nuevoId(){
    return (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : 'id-' + Date.now() + '-' + Math.floor(Math.random()*1e9);
  }

  // ---------- Almacenamiento local ----------
  function cargarLocal(){
    var crudo = null;
    try{
      crudo = localStorage.getItem(CLAVE);
      if(crudo){
        var d = JSON.parse(crudo);
        if(d && typeof d === 'object' && Array.isArray(d.movimientos)){
          return {
            saldoInicial: (typeof d.saldoInicial === 'number' && isFinite(d.saldoInicial)) ? d.saldoInicial : 0,
            movimientos: sanear(d.movimientos)
          };
        }
      }
    }catch(e){
      // conservar copia de los datos corruptos antes de arrancar limpio
      try{ if(crudo) localStorage.setItem(CLAVE + '-corrupto', crudo); }catch(_e){}
      alert('Los datos guardados en este navegador estaban dañados y no se pudieron leer.\nSe guardó una copia interna; si tienes un respaldo (.json), restáuralo con «Restaurar respaldo».');
    }
    return { saldoInicial: 0, movimientos: [] };
  }

  function guardarLocal(){
    try{
      localStorage.setItem(CLAVE, JSON.stringify(datos));
    }catch(e){
      alert('No se pudo guardar en este navegador. Exporta un respaldo para no perder los datos.');
    }
  }

  // ---------- Almacenamiento online (Supabase) ----------
  function errorLegible(err){
    var m = (err && (err.message || err.error_description)) || '';
    if(/relation .* does not exist|Could not find the table|Could not find the function|PGRST205|PGRST202/i.test(m)){
      return 'La base de datos no está configurada todavía: corre setup.sql (completo y actualizado) en el SQL Editor de Supabase.';
    }
    if(/JWT|token|expired|401|refresh/i.test(m)) return 'Tu sesión caducó. Recarga la página y vuelve a entrar.';
    if(/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Sin conexión. Revisa tu internet e intenta de nuevo.';
    return m || 'Error desconocido.';
  }

  // cuántas operaciones de escritura están en vuelo (para que refrescar() no se cruce)
  var opsEnVuelo = 0;
  function conOp(promesa){
    opsEnVuelo++;
    return promesa.then(
      function(v){ opsEnVuelo--; return v; },
      function(e){ opsEnVuelo--; throw e; }
    );
  }

  function cargarRemoto(){
    return Promise.all([
      sb.from('trota_movimientos').select('id,fecha,tipo,categoria,concepto,monto').order('fecha',{ascending:true}).order('creado',{ascending:true}).order('id',{ascending:true}),
      sb.from('trota_saldo').select('saldo_inicial').eq('id',1).maybeSingle()
    ]).then(function(res){
      var movs = res[0], saldo = res[1];
      if(movs.error) throw movs.error;
      if(saldo.error) throw saldo.error;
      datos = {
        saldoInicial: saldo.data ? Number(saldo.data.saldo_inicial) : 0,
        movimientos: sanear((movs.data || []).map(function(r){
          return { id: r.id, fecha: r.fecha, tipo: r.tipo, categoria: r.categoria, concepto: r.concepto || '', monto: Number(r.monto) };
        }))
      };
    });
  }

  // ---------- Operaciones (funcionan en ambos modos; devuelven Promise<bool>) ----------
  function opAgregar(mov){
    if(!modoOnline){
      mov.id = nuevoId();
      datos.movimientos.push(mov);
      guardarLocal();
      return Promise.resolve(true);
    }
    // id generado en el cliente: si la red falla DESPUÉS de guardar y el
    // usuario reintenta, el duplicado choca (23505) y se trata como éxito
    var fila = { fecha: mov.fecha, tipo: mov.tipo, categoria: mov.categoria, concepto: mov.concepto, monto: mov.monto };
    if(window.crypto && crypto.randomUUID) fila.id = mov.id || (mov.id = crypto.randomUUID());
    return conOp(sb.from('trota_movimientos')
      .insert(fila)
      .select().single()
      .then(function(res){
        if(res.error){
          if(res.error.code === '23505') return true; // ya estaba guardado de un intento anterior
          throw res.error;
        }
        mov.id = res.data.id;
        return true;
      })
      .then(function(ok){
        if(ok && !datos.movimientos.some(function(x){ return x.id === mov.id; })) datos.movimientos.push(mov);
        return ok;
      })
      .catch(function(err){ alert('No se pudo guardar el movimiento.\n' + errorLegible(err)); return false; }));
  }

  function opActualizar(id, cambios){
    var aplicar = function(){
      var mov = datos.movimientos.find(function(x){ return x.id === id; });
      if(mov){ mov.fecha = cambios.fecha; mov.categoria = cambios.categoria; mov.concepto = cambios.concepto; mov.monto = cambios.monto; }
    };
    if(!modoOnline){ aplicar(); guardarLocal(); return Promise.resolve(true); }
    return conOp(sb.from('trota_movimientos')
      .update({ fecha: cambios.fecha, categoria: cambios.categoria, concepto: cambios.concepto, monto: cambios.monto })
      .eq('id', id)
      .select()
      .then(function(res){
        if(res.error) throw res.error;
        if(!res.data || !res.data.length){
          // otro socio lo borró: avisar y resincronizar
          alert('Este movimiento ya no existe (lo eliminaron desde otro dispositivo).');
          return cargarRemoto().then(function(){ cerrarForm(); pintar(); return false; });
        }
        aplicar();
        return true;
      })
      .catch(function(err){ alert('No se pudo guardar el cambio.\n' + errorLegible(err)); return false; }));
  }

  function opBorrar(id){
    var aplicar = function(){ datos.movimientos = datos.movimientos.filter(function(x){ return x.id !== id; }); };
    if(!modoOnline){ aplicar(); guardarLocal(); return Promise.resolve(true); }
    return conOp(sb.from('trota_movimientos').delete().eq('id', id)
      .then(function(res){
        if(res.error) throw res.error;
        aplicar();
        return true;
      })
      .catch(function(err){ alert('No se pudo eliminar.\n' + errorLegible(err)); return false; }));
  }

  function opSaldo(n){
    if(!modoOnline){ datos.saldoInicial = n; guardarLocal(); return Promise.resolve(true); }
    return conOp(sb.from('trota_saldo').upsert({ id: 1, saldo_inicial: n })
      .then(function(res){
        if(res.error) throw res.error;
        datos.saldoInicial = n;
        return true;
      })
      .catch(function(err){ alert('No se pudo guardar el saldo.\n' + errorLegible(err)); return false; }));
  }

  // Reemplaza TODO (restaurar respaldo) — en una sola transacción del
  // lado del servidor (función trota_reemplazar de setup.sql): o entra
  // todo el respaldo o no cambia nada.
  function opReemplazarTodo(nuevos){
    if(!modoOnline){
      datos = nuevos; guardarLocal();
      return Promise.resolve(true);
    }
    return conOp(sb.rpc('trota_reemplazar', {
      movs: nuevos.movimientos.map(function(m){
        return { fecha: m.fecha, tipo: m.tipo, categoria: m.categoria, concepto: m.concepto, monto: m.monto };
      }),
      saldo: nuevos.saldoInicial
    })
      .then(function(res){
        if(res.error) throw res.error;
        return cargarRemoto().then(function(){ return true; });
      })
      .catch(function(err){ alert('No se pudo restaurar el respaldo. No se cambió nada; intenta de nuevo.\n' + errorLegible(err)); return false; }));
  }

  // ---------- Fechas (strings YYYY-MM-DD; sin objetos Date para evitar líos de zona horaria) ----------
  function fechaLocalISO(d){
    return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  }
  function claveMes(y,m){ return y + '-' + String(m).padStart(2,'0'); }
  function tituloMes(y,m){ return MESES[m-1] + ' ' + y; }
  function fechaCorta(iso){
    var p = iso.split('-');
    return { dia: p[2], mes: MESES_CORTO[+p[1]-1] };
  }

  // ---------- Cálculos ----------
  function signo(mov){ return mov.tipo === 'ingreso' ? mov.monto : -mov.monto; }
  function redondear(n){ return Math.round(n * 100) / 100 + 0; } // "+ 0" normaliza el -0

  function movsDelMes(y,m){
    var k = claveMes(y,m);
    return datos.movimientos
      .filter(function(mv){ return mv.fecha.slice(0,7) === k; })
      .sort(function(a,b){ return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0; });
  }

  function saldoAnterior(y,m){
    var inicio = claveMes(y,m) + '-01';
    var s = datos.saldoInicial;
    datos.movimientos.forEach(function(mv){ if(mv.fecha < inicio) s += signo(mv); });
    return redondear(s);
  }

  function resumenMes(y,m){
    var movs = movsDelMes(y,m);
    var ing = 0, egr = 0;
    var porCatIng = {}, porCatEgr = {};
    CATS.ingreso.forEach(function(c){ porCatIng[c] = 0; });
    CATS.egreso.forEach(function(c){ porCatEgr[c] = 0; });
    movs.forEach(function(mv){
      if(mv.tipo === 'ingreso'){ ing += mv.monto; porCatIng[mv.categoria] = (porCatIng[mv.categoria] || 0) + mv.monto; }
      else{ egr += mv.monto; porCatEgr[mv.categoria] = (porCatEgr[mv.categoria] || 0) + mv.monto; }
    });
    var anterior = saldoAnterior(y,m);
    return {
      movs: movs, anterior: anterior,
      ingresos: redondear(ing), egresos: redondear(egr),
      porCatIng: porCatIng, porCatEgr: porCatEgr,
      final: redondear(anterior + ing - egr)
    };
  }

  // ---------- Render ----------
  function pintar(){
    var r = resumenMes(vista.y, vista.m);
    $('mesTitulo').textContent = tituloMes(vista.y, vista.m);
    $('valAnterior').textContent = fmtMXN.format(r.anterior);
    $('valAnterior').classList.toggle('neg', r.anterior < 0);
    $('valIngresos').textContent = fmtMXN.format(r.ingresos);
    $('valEgresos').textContent = fmtMXN.format(r.egresos);
    $('valFinal').textContent = fmtMXN.format(r.final);

    var cont = $('listaMovs');
    cont.innerHTML = '';
    if(!r.movs.length){
      var v = document.createElement('div');
      v.className = 'vacio';
      v.textContent = 'Sin movimientos en ' + tituloMes(vista.y, vista.m) + '. Registra un ingreso o un egreso arriba.';
      cont.appendChild(v);
      return;
    }
    // en pantalla lo más reciente va arriba (el CSV y el reporte impreso siguen en orden cronológico)
    r.movs.slice().reverse().forEach(function(mv){
      var fila = document.createElement('div');
      fila.className = 'mov ' + mv.tipo;
      fila.setAttribute('role','button');
      fila.tabIndex = 0;
      fila.title = 'Editar movimiento';

      var f = fechaCorta(mv.fecha);
      var fecha = document.createElement('div');
      fecha.className = 'fecha';
      var diaB = document.createElement('b'); diaB.textContent = f.dia;
      fecha.appendChild(diaB);
      fecha.appendChild(document.createTextNode(f.mes));

      var det = document.createElement('div');
      det.className = 'detalle';
      var cat = document.createElement('span');
      cat.className = 'cat'; cat.textContent = mv.categoria;
      det.appendChild(cat);
      if(mv.concepto){
        var con = document.createElement('div');
        con.className = 'concepto'; con.textContent = mv.concepto;
        det.appendChild(con);
      }

      var monto = document.createElement('div');
      monto.className = 'monto';
      monto.textContent = (mv.tipo === 'ingreso' ? '+' : '−') + fmtMXN.format(mv.monto);

      var editIco = document.createElement('span');
      editIco.className = 'editicono';
      editIco.setAttribute('aria-hidden','true');
      editIco.textContent = '✎';

      var borrar = document.createElement('button');
      borrar.className = 'borrar';
      borrar.setAttribute('aria-label','Eliminar movimiento');
      borrar.textContent = '✕';
      borrar.addEventListener('click', function(ev){
        ev.stopPropagation();
        var desc = mv.categoria + (mv.concepto ? ' — ' + mv.concepto : '') + ' por ' + fmtMXN.format(mv.monto);
        if(confirm('¿Eliminar este movimiento?\n' + desc)){
          opBorrar(mv.id).then(function(ok){
            if(!ok) return;
            if(editandoId === mv.id) cerrarForm();
            pintar();
          });
        }
      });

      fila.appendChild(fecha);
      fila.appendChild(det);
      fila.appendChild(monto);
      fila.appendChild(editIco);
      fila.appendChild(borrar);
      fila.addEventListener('click', function(){ abrirForm(mv.tipo, mv); });
      fila.addEventListener('keydown', function(ev){
        if(ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); abrirForm(mv.tipo, mv); }
      });
      cont.appendChild(fila);
    });
  }

  // ---------- Formulario ----------
  function llenarCategorias(tipo, seleccion){
    var sel = $('inpCategoria');
    sel.innerHTML = '';
    if(!seleccion){
      var ph = document.createElement('option');
      ph.value = ''; ph.textContent = 'Elige categoría…';
      ph.disabled = true; ph.selected = true;
      sel.appendChild(ph);
    }
    CATS[tipo].forEach(function(c){
      var o = document.createElement('option');
      o.value = c; o.textContent = c;
      sel.appendChild(o);
    });
    if(seleccion && CATS[tipo].indexOf(seleccion) !== -1) sel.value = seleccion;
  }

  function abrirForm(tipo, mov){
    formTipo = tipo;
    editandoId = mov ? mov.id : null;
    $('formTipoLbl').textContent = tipo;
    $('formTitulo').firstChild.textContent = (mov ? 'Editar ' : 'Registrar ');
    $('btnGuardar').textContent = mov ? 'Guardar cambios' : 'Guardar';
    llenarCategorias(tipo, mov && mov.categoria);
    $('inpFecha').value = mov ? mov.fecha : fechaSugerida();
    $('inpMonto').value = mov ? mov.monto : '';
    $('inpConcepto').value = (mov && mov.concepto) || '';
    $('formPanel').classList.add('abierto');
    $('formPanel').classList.toggle('editando', !!mov);
    // al editar no robamos el foco (en el celular saltaría el teclado)
    if(!mov) $('inpMonto').focus();
  }

  // si estás viendo el mes actual sugiere hoy; si no, el día 1 del mes visible
  function fechaSugerida(){
    var hoyISO = fechaLocalISO(new Date());
    if(hoyISO.slice(0,7) === claveMes(vista.y, vista.m)) return hoyISO;
    return claveMes(vista.y, vista.m) + '-01';
  }

  function cerrarForm(){
    editandoId = null;
    $('formPanel').classList.remove('abierto','editando');
    $('formMov').reset();
  }

  $('btnNuevoIngreso').addEventListener('click', function(){ abrirForm('ingreso'); });
  $('btnNuevoEgreso').addEventListener('click', function(){ abrirForm('egreso'); });
  $('btnCancelar').addEventListener('click', cerrarForm);

  $('formMov').addEventListener('submit', function(ev){
    ev.preventDefault();
    var fecha = $('inpFecha').value;
    var monto = redondear(parseFloat($('inpMonto').value));
    var categoria = $('inpCategoria').value;
    var concepto = $('inpConcepto').value.trim();
    if(!/^\d{4}-\d{2}-\d{2}$/.test(fecha)){ alert('Elige una fecha válida.'); return; }
    if(!(monto > 0)){ alert('El monto debe ser mayor a cero.'); return; }
    if(CATS[formTipo].indexOf(categoria) === -1){ alert('Elige una categoría.'); return; }

    var listo;
    if(editandoId){
      listo = opActualizar(editandoId, { fecha: fecha, monto: monto, categoria: categoria, concepto: concepto });
    }else{
      listo = opAgregar({ fecha: fecha, tipo: formTipo, categoria: categoria, concepto: concepto, monto: monto });
    }
    var btn = $('btnGuardar');
    btn.disabled = true;
    listo.then(function(ok){
      btn.disabled = false;
      if(!ok) return; // el error ya se mostró; no cerramos el formulario para no perder lo tecleado
      // si el movimiento quedó en otro mes, brinca a ese mes para que se vea
      vista = { y: +fecha.slice(0,4), m: +fecha.slice(5,7) };
      cerrarForm();
      pintar();
    });
  });

  // ---------- Navegación de mes ----------
  $('mesAnt').addEventListener('click', function(){
    vista.m--; if(vista.m < 1){ vista.m = 12; vista.y--; }
    cerrarForm(); pintar();
  });
  $('mesSig').addEventListener('click', function(){
    vista.m++; if(vista.m > 12){ vista.m = 1; vista.y++; }
    cerrarForm(); pintar();
  });

  // ---------- Saldo anterior / saldo inicial ----------
  // El diálogo pregunta en términos del dueño («¿cuál debe ser el saldo anterior de este mes?»)
  // y de ahí deriva el saldo inicial global: saldoInicial = deseado − (movimientos previos al mes).
  var dlg = $('dlgSaldo');
  $('btnSaldoInicial').addEventListener('click', function(){
    // en línea: traer datos frescos antes de calcular (otro socio pudo capturar algo)
    var listo = (modoOnline && sesion) ? cargarRemoto().then(pintar) : Promise.resolve();
    listo.then(function(){
      $('dlgSaldoMes').textContent = tituloMes(vista.y, vista.m);
      $('inpSaldoInicial').value = saldoAnterior(vista.y, vista.m);
      if(dlg.showModal) dlg.showModal();
      else{
        var v = prompt('¿Cuál debe ser el saldo anterior de ' + tituloMes(vista.y, vista.m) + '? (MXN)', saldoAnterior(vista.y, vista.m));
        if(v !== null) fijarSaldoAnterior(v);
      }
    }).catch(function(err){
      alert('No se pudo consultar el saldo actual.\n' + errorLegible(err));
    });
  });
  $('btnSaldoOk').addEventListener('click', function(){
    if(fijarSaldoAnterior($('inpSaldoInicial').value) && dlg.close) dlg.close();
  });
  $('btnSaldoCancel').addEventListener('click', function(){ if(dlg.close) dlg.close(); });

  function fijarSaldoAnterior(v){
    var s = String(v == null ? '' : v).trim();
    var n = parseFloat(s);
    if(s === '' || !isFinite(n) || /,/.test(s)){
      alert('Escribe un monto válido (sin comas). El saldo no se modificó.');
      return false;
    }
    var deseado = redondear(n);
    var previos = redondear(saldoAnterior(vista.y, vista.m) - datos.saldoInicial);
    opSaldo(redondear(deseado - previos)).then(function(ok){ if(ok) pintar(); });
    return true;
  }

  // ---------- Reporte CSV ----------
  function csvCampo(v){
    v = String(v == null ? '' : v);
    if(/^[=+\-@]/.test(v)) v = "'" + v; // que Excel no lo interprete como fórmula
    if(/[",\n\r]/.test(v)) v = '"' + v.replace(/"/g,'""') + '"';
    return v;
  }
  function num(n){ return n.toFixed(2); }

  function generarCSV(){
    var r = resumenMes(vista.y, vista.m);
    var t = tituloMes(vista.y, vista.m);
    var L = [];
    L.push(['TROTA · Run & café — Reporte mensual de caja', t]);
    L.push(['Generado', fechaLocalISO(new Date())]);
    L.push([]);
    L.push(['RESUMEN','MXN']);
    L.push(['Saldo anterior', num(r.anterior)]);
    L.push([]);
    L.push(['INGRESOS','']);
    CATS.ingreso.forEach(function(c){ L.push([c, num(r.porCatIng[c] || 0)]); });
    L.push(['Total ingresos', num(r.ingresos)]);
    L.push([]);
    L.push(['EGRESOS','']);
    CATS.egreso.forEach(function(c){ L.push([c, num(r.porCatEgr[c] || 0)]); });
    L.push(['Total egresos', num(r.egresos)]);
    L.push([]);
    L.push(['Flujo neto del mes', num(redondear(r.ingresos - r.egresos))]);
    L.push(['Saldo final', num(r.final)]);
    L.push([]);
    L.push(['MOVIMIENTOS']);
    L.push(['Fecha','Tipo','Categoría','Concepto','Ingreso','Egreso']);
    r.movs.forEach(function(mv){
      L.push([
        mv.fecha,
        mv.tipo === 'ingreso' ? 'Ingreso' : 'Egreso',
        mv.categoria,
        mv.concepto || '',
        mv.tipo === 'ingreso' ? num(mv.monto) : '',
        mv.tipo === 'egreso' ? num(mv.monto) : ''
      ]);
    });
    return L.map(function(fila){ return fila.map(csvCampo).join(','); }).join('\r\n');
  }

  function descargar(nombre, contenido, tipoMime){
    var blob = new Blob([contenido], {type: tipoMime});
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  $('btnCSV').addEventListener('click', function(){
    var csv = '\uFEFF' + generarCSV(); // BOM para que Excel lea acentos
    descargar('Trota-Caja-' + claveMes(vista.y, vista.m) + '.csv', csv, 'text/csv;charset=utf-8');
  });

  // ---------- Reporte imprimible ----------
  function esc(s){
    return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];
    });
  }

  function generarReporteHTML(){
    var r = resumenMes(vista.y, vista.m);
    var t = tituloMes(vista.y, vista.m);
    var logo = document.querySelector('header img.logo').src;
    var h = '';
    h += '<div class="rep-head">';
    h += '<div><h1>Reporte mensual de caja — ' + esc(t) + '</h1>';
    h += '<div class="sub">Trota · Run &amp; café · Mérida 81, Roma Norte, CDMX · Generado el ' + esc(fechaLocalISO(new Date())) + '</div></div>';
    h += '<div class="rep-marca"><img src="' + logo + '" alt="Trota"></div>';
    h += '</div>';

    h += '<h2>Resumen</h2><table><tbody>';
    h += '<tr><td>Saldo anterior</td><td class="num">' + fmtMXN.format(r.anterior) + '</td></tr>';
    CATS.ingreso.forEach(function(c){
      h += '<tr><td>Ingresos — ' + esc(c) + '</td><td class="num">' + fmtMXN.format(r.porCatIng[c] || 0) + '</td></tr>';
    });
    h += '<tr class="total"><td>Total ingresos</td><td class="num">' + fmtMXN.format(r.ingresos) + '</td></tr>';
    CATS.egreso.forEach(function(c){
      h += '<tr><td>Egresos — ' + esc(c) + '</td><td class="num">' + fmtMXN.format(r.porCatEgr[c] || 0) + '</td></tr>';
    });
    h += '<tr class="total"><td>Total egresos</td><td class="num">' + fmtMXN.format(r.egresos) + '</td></tr>';
    h += '<tr><td>Flujo neto del mes</td><td class="num">' + fmtMXN.format(redondear(r.ingresos - r.egresos)) + '</td></tr>';
    h += '<tr class="gran-total"><td>Saldo final</td><td class="num">' + fmtMXN.format(r.final) + '</td></tr>';
    h += '</tbody></table>';

    h += '<h2>Movimientos (' + r.movs.length + ')</h2>';
    if(r.movs.length){
      h += '<table><thead><tr><th>Fecha</th><th>Tipo</th><th>Categoría</th><th>Concepto</th><th class="num">Ingreso</th><th class="num">Egreso</th></tr></thead><tbody>';
      r.movs.forEach(function(mv){
        h += '<tr><td>' + esc(mv.fecha) + '</td><td>' + (mv.tipo === 'ingreso' ? 'Ingreso' : 'Egreso') + '</td><td>' + esc(mv.categoria) + '</td><td>' + esc(mv.concepto || '') + '</td>';
        h += '<td class="num">' + (mv.tipo === 'ingreso' ? fmtMXN.format(mv.monto) : '') + '</td>';
        h += '<td class="num">' + (mv.tipo === 'egreso' ? fmtMXN.format(mv.monto) : '') + '</td></tr>';
      });
      h += '</tbody></table>';
    }else{
      h += '<p class="sub">Sin movimientos registrados este mes.</p>';
    }
    return h;
  }

  // el reporte se regenera SIEMPRE al imprimir (también con Cmd+P o Compartir→Imprimir)
  window.addEventListener('beforeprint', function(){ $('reporte').innerHTML = generarReporteHTML(); });
  window.addEventListener('afterprint', function(){ $('reporte').innerHTML = ''; });
  $('btnImprimir').addEventListener('click', function(){
    $('reporte').innerHTML = generarReporteHTML(); // respaldo para navegadores sin beforeprint
    window.print();
  });

  // ---------- Respaldo / restauración ----------
  $('btnRespaldo').addEventListener('click', function(){
    descargar('Trota-Caja-respaldo-' + fechaLocalISO(new Date()) + '.json', JSON.stringify(datos, null, 2), 'application/json');
  });

  $('btnRestaurar').addEventListener('click', function(){ $('inpRestaurar').click(); });
  $('inpRestaurar').addEventListener('change', function(){
    var f = this.files && this.files[0];
    this.value = '';
    if(!f) return;
    var lector = new FileReader();
    lector.onerror = function(){ alert('No se pudo leer el archivo. Inténtalo de nuevo.'); };
    lector.onload = function(){
      try{
        var d = JSON.parse(lector.result);
        if(!d || !Array.isArray(d.movimientos)) throw new Error('formato');
        var validos = sanear(d.movimientos);
        var aviso = '¿Restaurar este respaldo? Se reemplazarán TODOS los datos actuales'
          + (modoOnline ? ' (de todos los meses y para todos los usuarios)' : '')
          + ' con ' + validos.length + ' movimientos.';
        if(d.movimientos.length !== validos.length){
          aviso += '\nOjo: ' + (d.movimientos.length - validos.length) + ' registros del archivo estaban incompletos y se omitirán.';
        }
        if(!confirm(aviso)) return;
        opReemplazarTodo({
          saldoInicial: (typeof d.saldoInicial === 'number' && isFinite(d.saldoInicial)) ? redondear(d.saldoInicial) : 0,
          movimientos: validos
        }).then(function(ok){
          if(!ok) return;
          cerrarForm(); pintar();
        });
      }catch(e){
        alert('El archivo no es un respaldo válido de Trota Caja.');
      }
    };
    lector.readAsText(f);
  });

  // ---------- Refresco (otra pestaña / otro dispositivo / volver a la app) ----------
  var refrescando = false;
  function refrescar(){
    if(refrescando || opsEnVuelo > 0) return;
    if($('formPanel').classList.contains('abierto')) return; // no pisar lo que se está capturando
    if(dlg.open) return;
    if(modoOnline){
      if(!sesion || !sb) return;
      refrescando = true;
      cargarRemoto().then(pintar).catch(function(){}).then(function(){ refrescando = false; });
    }else{
      datos = cargarLocal();
      pintar();
    }
  }
  document.addEventListener('visibilitychange', function(){ if(!document.hidden) refrescar(); });
  window.addEventListener('pageshow', function(e){ if(e.persisted) refrescar(); });
  window.addEventListener('storage', function(e){ if(!modoOnline && e.key === CLAVE) refrescar(); });

  // ---------- Login (solo modo online) ----------
  function mostrarLogin(mensaje){
    $('login').hidden = false;
    $('loginError').textContent = mensaje || '';
    $('loginCargando').hidden = true;
    $('formLogin').hidden = false;
  }
  function loginCargando(texto){
    $('login').hidden = false;
    $('formLogin').hidden = true;
    $('loginError').textContent = '';
    $('loginCargando').textContent = texto;
    $('loginCargando').hidden = false;
  }
  function ocultarLogin(){
    $('login').hidden = true;
  }

  function alEntrar(s){
    sesion = s;
    loginCargando('Cargando la caja…');
    // 1) ¿este correo está autorizado?
    sb.from('trota_usuarios').select('email').eq('email', s.user.email).maybeSingle()
      .then(function(res){
        if(res.error) throw res.error;
        if(!res.data){
          sb.auth.signOut();
          sesion = null;
          mostrarLogin('Tu cuenta (' + s.user.email + ') no tiene acceso a la caja. Pide a un socio que te agregue desde «Usuarios».');
          return null;
        }
        // 2) cargar datos
        return cargarRemoto().then(function(){
          ocultarLogin();
          $('btnSalir').hidden = false;
          $('btnUsuarios').hidden = false;
          $('sepUsuarios').hidden = false;
          revisarImportacionLocal();
          pintar();
        });
      })
      .catch(function(err){
        sesion = null;
        mostrarLogin(errorLegible(err));
      });
  }

  $('formLogin').addEventListener('submit', function(ev){
    ev.preventDefault();
    var email = normalizarUsuario($('loginEmail').value);
    var pass = $('loginPass').value;
    if(!email){ mostrarLogin('Escribe tu usuario.'); return; }
    loginCargando('Entrando…');
    sb.auth.signInWithPassword({ email: email, password: pass })
      .then(function(res){
        if(res.error){
          var m = /Invalid login credentials/i.test(res.error.message || '')
            ? 'Correo o contraseña incorrectos.'
            : errorLegible(res.error);
          mostrarLogin(m);
          return;
        }
        alEntrar(res.data.session);
      })
      .catch(function(err){ mostrarLogin(errorLegible(err)); });
  });

  $('btnSalir').addEventListener('click', function(){
    if(!confirm('¿Cerrar sesión?')) return;
    var fin = function(){ location.reload(); };
    if(sb) sb.auth.signOut().then(fin).catch(fin); else fin();
  });

  // ---------- Importar datos capturados antes en este navegador ----------
  function revisarImportacionLocal(){
    try{
      if(localStorage.getItem(CLAVE + '-migrado')) return;
      var crudo = localStorage.getItem(CLAVE);
      if(!crudo) return;
      var d = JSON.parse(crudo);
      var locales = sanear((d && d.movimientos) || []);
      if(!locales.length) return;
      $('importTexto').textContent = 'Hay ' + locales.length + ' movimientos guardados en este navegador (de la versión sin contraseña). ¿Los subimos a la caja online?';
      $('importBanner').hidden = false;
      $('btnImportarSi').onclick = function(){
        $('btnImportarSi').disabled = true;
        conOp(sb.from('trota_movimientos').insert(locales.map(function(m){
          return { fecha: m.fecha, tipo: m.tipo, categoria: m.categoria, concepto: m.concepto, monto: m.monto };
        })))
        .then(function(res){
          if(res.error) throw res.error;
          // importado con éxito: los datos ya viven online, fuera la copia local
          // (si vuelven a capturar algo con ?local, el aviso reaparecerá)
          try{ localStorage.removeItem(CLAVE); }catch(_e){}
          $('importBanner').hidden = true;
          var saldoLocal = (d && typeof d.saldoInicial === 'number' && isFinite(d.saldoInicial)) ? redondear(d.saldoInicial) : 0;
          // solo tomar el saldo inicial local si el online aún no se ha fijado
          if(saldoLocal !== 0 && datos.saldoInicial === 0){
            return opSaldo(saldoLocal).then(function(ok){
              if(!ok) alert('Los movimientos sí se importaron, pero el saldo inicial no se pudo guardar: ajústalo con el lápiz ✎ de «Saldo anterior».');
            });
          }
        })
        .then(function(){
          return cargarRemoto().then(pintar).catch(function(){
            alert('Importados correctamente. No se pudo refrescar la vista: recarga la página para verlos.');
          });
        })
        .catch(function(err){
          $('btnImportarSi').disabled = false;
          alert('No se pudieron importar.\n' + errorLegible(err));
        });
      };
      $('btnImportarNo').onclick = function(){
        localStorage.setItem(CLAVE + '-migrado', '1');
        $('importBanner').hidden = true;
      };
    }catch(e){ /* datos locales ilegibles: no estorbar */ }
  }

  // ---------- Usuarios (solo modo online) ----------
  // Alta: se crea la cuenta (signUp con un cliente aparte para no tocar la
  // sesión actual) y se agrega el correo a trota_usuarios (la lista que da
  // acceso). Baja: se quita de la lista; la cuenta queda sin acceso a nada.
  var dlgUsuarios = $('dlgUsuarios');

  function pintarUsuarios(lista){
    var cont = $('listaUsuarios');
    cont.innerHTML = '';
    lista.forEach(function(u){
      var fila = document.createElement('div');
      fila.className = 'usuario-fila';
      var nombre = document.createElement('span');
      nombre.textContent = nombreCorto(u.email);
      nombre.title = u.email;
      fila.appendChild(nombre);
      if(sesion && u.email === normalizarUsuario(sesion.user.email)){
        var tu = document.createElement('span');
        tu.className = 'usuario-tu';
        tu.textContent = 'tú';
        fila.appendChild(tu);
      }else{
        var quitar = document.createElement('button');
        quitar.className = 'usuario-quitar';
        quitar.setAttribute('aria-label','Quitar acceso a ' + u.email);
        quitar.textContent = '✕';
        quitar.addEventListener('click', function(){
          if(!confirm('¿Quitar el acceso de ' + nombreCorto(u.email) + '? Ya no podrá entrar a la caja.')) return;
          conOp(sb.from('trota_usuarios').delete().eq('email', u.email)
            .then(function(res){
              if(res.error) throw res.error;
              return abrirUsuarios();
            })
            .catch(function(err){ $('usuariosError').textContent = 'No se pudo quitar. ' + errorLegible(err); }));
        });
        fila.appendChild(quitar);
      }
      cont.appendChild(fila);
    });
  }

  function abrirUsuarios(){
    $('usuariosError').textContent = '';
    return sb.from('trota_usuarios').select('email').order('email',{ascending:true})
      .then(function(res){
        if(res.error) throw res.error;
        pintarUsuarios(res.data || []);
        if(!dlgUsuarios.open && dlgUsuarios.showModal) dlgUsuarios.showModal();
      })
      .catch(function(err){ alert('No se pudo consultar la lista de usuarios.\n' + errorLegible(err)); });
  }

  $('btnUsuarios').addEventListener('click', function(){ abrirUsuarios(); });
  $('btnUsuariosCerrar').addEventListener('click', function(){
    $('inpNuevoUsuario').value = ''; $('inpNuevaClave').value = '';
    if(dlgUsuarios.close) dlgUsuarios.close();
  });

  $('btnAgregarUsuario').addEventListener('click', function(){
    var email = normalizarUsuario($('inpNuevoUsuario').value);
    var clave = $('inpNuevaClave').value;
    var err = $('usuariosError');
    err.textContent = '';
    if(!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)){ err.textContent = 'Escribe un usuario (p. ej. "marta") o un correo válido.'; return; }
    if(clave.length < 8){ err.textContent = 'La contraseña debe tener al menos 8 caracteres.'; return; }
    var btn = $('btnAgregarUsuario');
    btn.disabled = true;
    // cliente aparte: signUp iniciaría sesión como el usuario nuevo y nos sacaría
    var sbAlta = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    var avisoConfirmacion = false, avisoYaExistia = false;
    conOp(sbAlta.auth.signUp({ email: email, password: clave })
      .then(function(res){
        if(res.error){
          if(/already registered/i.test(res.error.message || '')){ avisoYaExistia = true; return null; } // la cuenta ya existía: solo dar acceso
          if(/Signups not allowed/i.test(res.error.message || '')) throw new Error('El registro está desactivado en Supabase. Actívalo en Authentication → Sign In / Providers → Email → "Allow new users to sign up".');
          throw res.error;
        }
        if(res.data && res.data.user && !res.data.session) avisoConfirmacion = true;
        return null;
      })
      .then(function(){
        return sb.from('trota_usuarios').insert({ email: email });
      })
      .then(function(res){
        if(res.error && res.error.code !== '23505') throw res.error; // 23505: ya estaba en la lista
        $('inpNuevoUsuario').value = ''; $('inpNuevaClave').value = '';
        if(avisoConfirmacion){
          alert('Usuario agregado, pero Supabase le envió un correo de confirmación y no podrá entrar hasta confirmarlo.\nPara que esto no haga falta: Authentication → Sign In / Providers → Email → desactiva "Confirm email".');
        }else if(avisoYaExistia){
          alert('Esa cuenta ya existía, así que solo se le dio acceso a la caja. Conserva su contraseña anterior (la que escribiste aquí no se usó).');
        }
        return abrirUsuarios();
      })
      .catch(function(err2){ err.textContent = 'No se pudo agregar. ' + errorLegible(err2); })
      .then(function(){ btn.disabled = false; }));
  });

  // ---------- Arranque ----------
  llenarCategorias('ingreso');
  // el logo del login reusa el data-URI del header (para no duplicarlo)
  var loginLogo = document.querySelector('#login .login-logo');
  if(loginLogo) loginLogo.src = document.querySelector('header img.logo').src;

  if(!('TROTA_CONFIG' in window)){
    // config.js no cargó (esto no pasa por "modo local": ahí config existe con URL vacía)
    mostrarLogin('No se pudo cargar la configuración. Revisa tu internet y recarga la página.');
    $('formLogin').hidden = true;
  }else if(modoOnline){
    if(!window.supabase){
      mostrarLogin('No se pudo cargar la conexión. Revisa tu internet y recarga la página.');
      $('formLogin').hidden = true;
    }else{
      sb = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
      // sesión cerrada o caducada mientras la app está abierta → volver al login
      sb.auth.onAuthStateChange(function(evento){
        if(evento === 'SIGNED_OUT' && sesion){
          sesion = null;
          $('btnSalir').hidden = true;
          $('btnUsuarios').hidden = true;
          $('sepUsuarios').hidden = true;
          mostrarLogin('Tu sesión terminó. Vuelve a entrar.');
        }
      });
      loginCargando('Un momento…');
      sb.auth.getSession()
        .then(function(res){
          var s = res.data && res.data.session;
          if(s) alEntrar(s); else mostrarLogin();
        })
        .catch(function(){ mostrarLogin(); });
    }
  }else{
    datos = cargarLocal();
    document.body.classList.add('modo-local');
    pintar();
  }
})();
