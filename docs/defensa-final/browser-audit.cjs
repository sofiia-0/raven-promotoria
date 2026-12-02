const { chromium } = require(process.env.RAVEN_PLAYWRIGHT);
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const base = 'http://127.0.0.1:8031';
const mysql = process.env.RAVEN_MYSQL;
const output = path.resolve(process.env.RAVEN_EVIDENCE_DIR);
const schema = 'raven_defensa_browser';
const account = (role) => role + '@defensa.test';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Managua' }).format(new Date());
const date = today;
const [year, month] = date.split('-').map(Number);
const normalizeDirectory = (input) => input.replace(/[\\/]+$/, '').replaceAll('\\', '/').toLowerCase();
const mysqlArgs = ['--no-defaults','--protocol=TCP','--host=127.0.0.1','--port=13329','--user=root','--raw','--batch','--skip-column-names','--default-character-set=utf8mb4',schema];
const sql = query => execFileSync(mysql, [...mysqlArgs,'--execute',query],{encoding:'utf8'}).trim();
assert.equal(sql('SELECT DATABASE()'),schema);
assert.equal(Number(sql('SELECT @@port')),13329);
assert.equal(normalizeDirectory(sql('SELECT @@datadir')),normalizeDirectory(process.env.RAVEN_BROWSER_DATA_DIR));
const sections = process.argv.slice(2);
const report = {fecha:date, motor:sql('SELECT @@version'), esquema:schema, revision:process.env.RAVEN_BROWSER_REVISION, casos:{}, evidencias:{}};
const select = (section) => !sections.length || sections.includes(section);
const promoterId = Number(sql("SELECT id FROM users WHERE email='promotora@defensa.test'"));
const secondId = Number(sql("SELECT id FROM users WHERE email='promotora-b@defensa.test'"));
const pharmacyId = (name) => Number(sql("SELECT id FROM pharmacies WHERE name='"+name+"'"));
const evidenceName = (id) => path.join(output,id+'.png');
const waitText = (page,text) => page.getByText(text,{exact:false}).first().waitFor({state:'visible'});
const button = (page,name) => page.getByRole('button',{name,exact:true});
const route = async (page,url,status=200) => {
  const response = await page.goto(base+url,{waitUntil:'domcontentloaded'});
  assert.equal(response.status(),status,url);
  if (status===200 && url!=='/login') await page.waitForFunction(()=>!!window.Livewire && !!window.Alpine);
};
async function shot(page,id,section=null) {
  await page.evaluate(()=>document.fonts.ready);
  if (section) await page.locator(section).screenshot({path:evidenceName(id),animations:'disabled'});
  else await page.screenshot({path:evidenceName(id),animations:'disabled'});
  report.evidencias[id] = new URL(page.url()).pathname;
}
async function login(browser,role,options={}) {
  const context = await browser.newContext({viewport:{width:1440,height:920},locale:'es-NI',timezoneId:'America/Managua',...options});
  await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
  const page=await context.newPage();
  page.setDefaultTimeout(8500);
  page.on('dialog',dialog=>dialog.accept());
  await route(page,'/login');
  await page.locator('input[type=email]').fill(account(role));
  await page.locator('input[type=password]').fill('password');
  await page.locator('button[type=submit]').first().click();
  const landing = {admin:'/admin',coordinacion:'/coordinator',promotora:'/promoter','promotora-b':'/promoter'};
  await page.waitForURL(base+landing[role]);
  return {context,page};
}
async function pickPharmacy(page,name) {
  const input=page.locator('.promoter-pharmacy-picker input[role=combobox]');
  await input.fill(name);
  await page.getByRole('option',{name:new RegExp(name,'i')}).click();
}
async function choose(page,id,search,expected) {
  const input=page.locator('#geo-'+id);
  await input.fill(search);
  await input.press('ArrowDown');
  await input.press('Enter');
  await page.waitForFunction(({id,expected})=>document.getElementById('geo-'+id)?.value===expected,{id,expected});
}
async function save() {
  await fs.writeFile(path.join(output,'navegador-'+(sections.join('-')||'todos')+'.json'),JSON.stringify(report,null,2));
}

(async()=>{
  await fs.mkdir(output,{recursive:true});
  const browser=await chromium.launch({channel:'msedge',headless:true});
  const promoter=(await login(browser,'promotora')).page;
  const coordinator=(await login(browser,'coordinacion')).page;
  async function test(id,action) {
    try {
      const data=await action();
      report.casos[id]={estado:'Aprobado',...data};
      console.log(id+' aprobado');
    } catch(error) {
      report.casos[id]={estado:'Fallido',observado:error.message.split('\n')[0]};
      console.error(id+' '+error.message);
      process.exitCode=1;
    } finally {await save();}
  }
  try {
    if(select('pv01')) await test('PV-01',async()=>{
      const scheduleRow=()=>sql(`SELECT id,status,COALESCE(submitted_at,'') FROM monthly_schedules WHERE promoter_id=${promoterId} AND year=${year} AND month=${month}`).split('\t');
      const activityRow=()=>sql(`SELECT a.id,p.name,a.scheduled_date FROM planned_activities a JOIN pharmacies p ON p.id=a.pharmacy_id JOIN planned_weeks w ON w.id=a.planned_week_id WHERE w.monthly_schedule_id=${Number(scheduleRow()[0])} AND p.name='Farmacia Demo Plan'`).split('\t');
      await route(promoter,'/promoter/planning');
      if (!scheduleRow()[0]) await button(promoter,'Crear cronograma').click();
      if (scheduleRow()[1]!=='ENVIADO') {
        await promoter.locator('#planning-date').waitFor();
        assert.equal(scheduleRow()[1],'BORRADOR');
        await shot(promoter,'PV-01-01-cronograma-borrador');
        if(!activityRow()[0]) {
          await promoter.locator('#planning-date').fill(date);
          await pickPharmacy(promoter,'Farmacia Demo Plan');
          await button(promoter,'Revisar selección').click();
          await button(promoter,'Confirmar 1 visita').click();
          await promoter.getByText(/se (agregó|agregaron|guardó|guardaron)|visita.*incorporada/i).first().waitFor({timeout:3000}).catch(()=>{});
          await promoter.waitForFunction(()=>!document.querySelector('[aria-labelledby="batch-preview-title"]'));
        }
        assert.equal(activityRow()[1],'Farmacia Demo Plan');
        assert.equal(activityRow()[2],date);
        await shot(promoter,'PV-01-02-actividad-persistida','[aria-labelledby="planning-agenda-title"]');
        await button(promoter,'Enviar cronograma').click();
      }
      await waitText(promoter,'Modo consulta');
      assert.equal(scheduleRow()[1],'ENVIADO');
      assert.ok(scheduleRow()[2]);
      assert.equal(await promoter.locator('#planning-entry').count(),0);
      await shot(promoter,'PV-01-03-enviado-solo-consulta');
      await route(coordinator,'/coordinator/schedules');
      await coordinator.getByRole('link',{name:/Ver cronograma.*Promotora QA A/s}).click();
      await waitText(coordinator,'Farmacia Demo Plan');
      await waitText(coordinator,'Enviado el');
      assert.match(coordinator.url(),new RegExp('/'+Number(scheduleRow()[0])+'$'));
      assert.equal(activityRow()[2],date);
      await shot(coordinator,'PV-01-04-consulta-coordinacion');
      return {periodo:date.slice(0,7),detalle:'Borrador, actividad persistida, envío, solo lectura y consulta del mismo cronograma por Coordinación',mysql:{cronograma:Number(scheduleRow()[0]),actividad:Number(activityRow()[0]),fecha:activityRow()[2],estado:scheduleRow()[1]},alcanceBloqueo:'Comprobación de modo consulta en navegador. La restricción del servicio se comprueba en PHPUnit.'};
    });

    if(select('pv02')) await test('PV-02', async()=>{
      const tablet={viewport:{width:768,height:1024},screen:{width:768,height:1024},hasTouch:true,isMobile:true,deviceScaleFactor:1};
      const coords={latitude:12.136389,longitude:-86.251389,accuracy:14};
      const visitCount=()=>Number(sql('SELECT COUNT(*) FROM visits'));
      const planned=Number(sql(`SELECT a.id FROM planned_activities a JOIN planned_weeks w ON w.id=a.planned_week_id JOIN monthly_schedules m ON m.id=w.monthly_schedule_id WHERE m.promoter_id=${promoterId} AND m.year=${year} AND m.month=${month} AND a.activity_type='VISITA' ORDER BY a.id LIMIT 1`));
      assert.ok(planned,'Se requiere el cronograma enviado de PV-01');
      const denied=await login(browser,'promotora',tablet);
      const cdp=await denied.context.newCDPSession(denied.page);
      const {targetInfo}=await cdp.send('Target.getTargetInfo');
      await cdp.send('Browser.setPermission',{permission:{name:'geolocation'},setting:'denied',origin:base,browserContextId:targetInfo.browserContextId});
      await route(denied.page,'/promoter/visits/register');
      const before=visitCount();
      await denied.page.locator('#capture-visit-location').click();
      await waitText(denied.page,'No se concedió el permiso de ubicación');
      assert.ok(await button(denied.page,'Registrar visita').isDisabled());
      assert.equal(visitCount(),before);
      await shot(denied.page,'PV-02-01-permiso-denegado','#visit-geo');
      await denied.context.close();
      const unavailable=await login(browser,'promotora',tablet);
      await unavailable.page.addInitScript(()=>Object.defineProperty(navigator,'geolocation',{value:{getCurrentPosition(_success,failed){failed({code:2,message:'Prueba sintética'});}}}));
      await route(unavailable.page,'/promoter/visits/register');
      await unavailable.page.locator('#capture-visit-location').click();
      await waitText(unavailable.page,'El dispositivo no pudo obtener una ubicación válida');
      assert.ok(await button(unavailable.page,'Registrar visita').isDisabled());
      assert.equal(visitCount(),before);
      await shot(unavailable.page,'PV-02-02-ubicacion-no-disponible','#visit-geo');
      await unavailable.context.close();

      const allowed=await login(browser,'promotora',{...tablet,geolocation:coords,permissions:['geolocation']});
      const checklistSize=Number(sql('SELECT COUNT(*) FROM checklist_items WHERE is_active=1'));
      async function checkSavedVisit(id) {
        await waitText(allowed.page,'Checklist');
        await waitText(allowed.page,'1 de '+checklistSize+' actividades registradas');
        const row=sql(`SELECT COALESCE(planned_activity_id,0),status,latitude,longitude,location_accuracy,(SELECT COUNT(*) FROM visit_checklist WHERE visit_id=${id} AND checked=1) FROM visits WHERE id=${id}`).split('\t');
        assert.deepEqual(row.slice(1).map((v,i)=>i===0?v:Number(v)),['REALIZADA',coords.latitude,coords.longitude,coords.accuracy,1]);
        return {id,link:Number(row[0])};
      }
      async function record(url, name, label) {
        await route(allowed.page,url);
        if (name) await pickPharmacy(allowed.page,name);
        await allowed.page.locator('#capture-visit-location').click();
        await waitText(allowed.page,'Ubicación capturada a las');
        const item=allowed.page.locator('.promoter-checklist-item input').first();
        await item.check();
        await choose(allowed.page,'objectiveId','Seguimiento','Seguimiento comercial');
        await shot(allowed.page,label,'#visit-geo');
        await button(allowed.page,'Registrar visita').click();
        await allowed.page.waitForURL(/\/promoter\/visits\/\d+$/);
        const id=Number(allowed.page.url().split('/').at(-1));
        return checkSavedVisit(id);
      }
      const existing=Number(sql('SELECT id FROM visits WHERE planned_activity_id='+planned+" AND status='REALIZADA'"));
      let inPlan;
      if(existing){
        await route(allowed.page,'/promoter/visits/'+existing);
        inPlan=await checkSavedVisit(existing);
      } else {
        inPlan=await record('/promoter/visits/register?actividad='+planned,null,'PV-02-03-coordenadas-simuladas');
      }
      assert.equal(inPlan.link,planned);
      await shot(allowed.page,'PV-02-04-checklist-persistido','section[aria-labelledby="checklist-title"]');
      const existingOutside=Number(sql(`SELECT id FROM visits WHERE pharmacy_id=${pharmacyId('Farmacia Demo Campo')} AND promoter_id=${promoterId} AND planned_activity_id IS NULL LIMIT 1`));
      let out;
      if(existingOutside){
        await route(allowed.page,'/promoter/visits/'+existingOutside);
        out=await checkSavedVisit(existingOutside);
      } else {
        out=await record('/promoter/visits/register','Farmacia Demo Campo','PV-02-05-geolocalizacion-fuera-plan');
      }
      assert.equal(out.link,0);
      await waitText(allowed.page,'Fuera de plan');
      await route(allowed.page,'/promoter/visits/history');
      await waitText(allowed.page,'Farmacia Demo Plan');
      await waitText(allowed.page,'Farmacia Demo Campo');
      await shot(allowed.page,'PV-02-06-historial-tableta');
      await allowed.context.close();
      return {detalle:'Chromium emuló tableta 768 × 1024 con permiso concedido y coordenadas sintéticas, permiso denegado y posición no disponible. Dos visitas realizadas, una de plan y otra fuera del plan, con un ítem marcado por visita.',mysql:{planificada:inPlan.id,fueraDePlan:out.id,aserciones:'vínculo, estado, coordenadas, precisión y respuestas'},pendiente:'GPS físico y uso por promotoras'};
    });

    if(select('pv03')) await test('PV-03',async()=>{
      const altaName='Farmacia Demo Alta';
      const rejectionName='Farmacia Demo Rechazo';
      const requestRow=(name)=>sql(`SELECT id,status,COALESCE(pharmacy_id,0),COALESCE(reviewed_by,0) FROM pharmacy_requests WHERE JSON_UNQUOTE(JSON_EXTRACT(data,'$.name'))='${name}' ORDER BY id DESC LIMIT 1`).split('\t');
      const bajaRow=(id)=>sql(`SELECT id,status,pharmacy_id,COALESCE(reviewed_by,0) FROM pharmacy_requests WHERE type='baja' AND pharmacy_id=${id} ORDER BY id DESC LIMIT 1`).split('\t');
      async function requestAlta(name) {
        await route(promoter,'/promoter/requests');
        await button(promoter,'Solicitar alta').click();
        await choose(promoter,'altaDepartment','Managua','Managua');
        await promoter.locator('#geo-altaCity:not([disabled])').waitFor();
        await choose(promoter,'altaCity','Managua','Managua');
        await promoter.locator('#field-altaName').fill(name);
        await promoter.locator('#field-altaAddress').fill('Barrio Demo, dirección sintética para defensa.');
        const category=promoter.locator('#geo-altaReasonCategoryId');
        if(await category.count()) await choose(promoter,'altaReasonCategoryId','Nuevo','Nuevo establecimiento identificado');
        await promoter.locator('#field-altaReason').fill('Solicitud ficticia para verificación de extremo a extremo.');
        await button(promoter,'Enviar solicitud de alta').click();
        await waitText(promoter,'Solicitud de alta registrada');
        assert.equal(requestRow(name)[1],'pending');
        assert.equal(pharmacyId(name),0);
      }
      async function review(id,action,capture) {
        await route(coordinator,'/coordinator/requests/'+Number(id));
        if(await coordinator.locator('#review-note').count()) {
          await coordinator.locator('#review-note').fill('Decisión de prueba documentada en la base aislada.');
          await button(coordinator,action).click();
          await coordinator.waitForFunction(()=>!document.querySelector('#review-note') || !!document.querySelector('[role=alert]'),{},{timeout:8500});
          await route(coordinator,'/coordinator/requests/'+Number(id));
        }
        await waitText(coordinator,'Historial de revisión');
        await shot(coordinator,capture,'[aria-labelledby="request-outcome"]');
      }
      if(!requestRow(altaName)[0]) {
        await requestAlta(altaName);
        await shot(promoter,'PV-03-01-alta-pendiente');
      }
      await route(promoter,'/coordinator/requests/'+Number(requestRow(altaName)[0]),403);
      await review(requestRow(altaName)[0],'Aprobar alta','PV-03-02-alta-aprobada');
      const id=pharmacyId(altaName);
      assert.ok(id);
      assert.equal(requestRow(altaName)[1],'approved');
      assert.equal(Number(requestRow(altaName)[2]),id);
      assert.ok(Number(requestRow(altaName)[3]));
      assert.equal(Number(sql(`SELECT COUNT(*) FROM pharmacy_assignments WHERE pharmacy_id=${id} AND promoter_id=${promoterId} AND ended_at IS NULL`)),1);

      async function requestBaja() {
        await route(promoter,'/promoter/requests');
        await button(promoter,'Solicitar baja').click();
        await promoter.locator('#baja-search').fill(altaName);
        await promoter.locator(`input[name="baja-pharmacy"][value="${id}"]`).check();
        const category=promoter.locator('#geo-bajaReasonCategoryId');
        if(await category.count()) await choose(promoter,'bajaReasonCategoryId','Cierre','Cierre confirmado');
        await promoter.locator('#field-bajaReason').fill('Cierre ficticio para verificación de extremo a extremo.');
        await button(promoter,'Enviar solicitud de baja').click();
      }
      await requestBaja();
      await waitText(promoter,'Solicitud de baja registrada');
      assert.equal(bajaRow(id)[1],'pending');
      assert.equal(sql('SELECT is_active FROM pharmacies WHERE id='+id),'1');
      const requestCount=sql(`SELECT COUNT(*) FROM pharmacy_requests WHERE pharmacy_id=${id} AND type='baja'`);
      await requestBaja();
      await promoter.getByText(/ya existe|ya tiene|solicitud pendiente/i).first().waitFor();
      assert.equal(sql(`SELECT COUNT(*) FROM pharmacy_requests WHERE pharmacy_id=${id} AND type='baja'`),requestCount);
      await shot(promoter,'PV-03-03-baja-duplicada-bloqueada');
      await review(bajaRow(id)[0],'Aprobar baja','PV-03-04-baja-aprobada');
      assert.equal(bajaRow(id)[1],'approved');
      assert.equal(sql('SELECT is_active FROM pharmacies WHERE id='+id),'0');
      assert.ok(Number(sql('SELECT COUNT(*) FROM pharmacy_assignments WHERE pharmacy_id='+id)));
      await route(promoter,'/promoter/pharmacies');
      await promoter.locator('#promoter-search').fill(altaName);
      await waitText(promoter,'No se encontraron establecimientos');
      await requestAlta(rejectionName);
      await review(requestRow(rejectionName)[0],'Rechazar','PV-03-05-rechazo-registrado');
      assert.equal(requestRow(rejectionName)[1],'rejected');
      assert.equal(pharmacyId(rejectionName),0);
      return {detalle:'Alta pendiente sin ficha, alta con asignación, baja pendiente sin desactivación, duplicado bloqueado, baja sin borrar historial y rechazo sin crear ficha. Acceso de Promotora a revisión de Coordinación denegado.',mysql:{alta:Number(requestRow(altaName)[0]),baja:Number(bajaRow(id)[0]),rechazo:Number(requestRow(rejectionName)[0]),farmacia:id}};
    });

    if(select('metricas')) await test('MET-01',async()=>{
      await route(coordinator,'/coordinator');
      const numerators=sql(`SELECT COUNT(*),SUM(planned_activity_id IS NOT NULL) FROM visits WHERE status='REALIZADA' AND DATE(CONVERT_TZ(visited_at,'+00:00','-06:00'))='${date}'`).split('\t').map(Number);
      assert.deepEqual(numerators,[2,1]);
      const metric=coordinator.locator('.ci-insight').filter({hasText:'Asertividad de la planificación'});
      assert.match(await metric.innerText(),/1 de 2.*50,0 %/s);
      await shot(coordinator,'MET-01-calculo-1-de-2');
      return {detalle:'Control independiente: 1 visita vinculada de 2 realizadas = 50,0 %',mysql:{total:2,dentro:1,fuera:1}};
    });

    if(select('permisos')) await test('ROL-01',async()=>{
      const alternate=(await login(browser,'promotora-b')).page;
      const admin=(await login(browser,'admin')).page;
      const plan=pharmacyId('Farmacia Demo Plan');
      const shared=pharmacyId('Farmacia Demo Campo');
      await route(admin,'/admin');
      await route(admin,'/coordinator/establishments',403);
      await route(coordinator,'/coordinator/establishments');
      await route(coordinator,'/promoter/pharmacies',403);
      await route(alternate,'/promoter/pharmacies/'+plan,404);
      await route(alternate,'/promoter/pharmacies/'+shared);
      await route(promoter,'/promoter/pharmacies/'+shared);
      await route(promoter,'/coordinator/establishments',403);
      assert.equal(sql(`SELECT COUNT(*) FROM pharmacy_assignments WHERE pharmacy_id=${shared} AND ended_at IS NULL`),'2');
      return {detalle:'Acceso a paneles por rol, ficha ajena denegada y ficha compartida visible desde ambas cuentas.'};
    });

    if(select('asignaciones')) await test('ROL-02',async()=>{
      const alternate=(await login(browser,'promotora-b')).page;
      const id=pharmacyId('Farmacia Demo Transferencia');
      const detail='/promoter/pharmacies/'+id;
      const assignments='/coordinator/assignments/'+id;
      const statusRows=()=>sql(`SELECT promoter_id,assignment_kind,ended_at IS NULL,COALESCE(replacement_assignment_id,0) FROM pharmacy_assignments WHERE pharmacy_id=${id} ORDER BY id`)
        .split('\n').map(row=>row.split('\t'));
      await route(alternate,detail);
      await route(promoter,detail,404);
      await route(coordinator,assignments);
      await button(coordinator,'Cobertura temporal').click();
      await choose(coordinator,'targetPromoterId','Promotora QA A','Promotora QA A');
      await coordinator.locator('#coverage-start').fill(date);
      await coordinator.locator('#coverage-end').fill(date);
      await button(coordinator,'Guardar cobertura').click();
      await coordinator.locator('details[data-kind=coverage] summary').waitFor();
      assert.ok(statusRows().some(row=>row[0]===String(promoterId)&&row[1]==='coverage'&&row[2]==='1'));
      await route(promoter,detail);
      await shot(coordinator,'ROL-02-01-cobertura-vigente','[aria-labelledby="assignment-current-title"]');
      await coordinator.locator('details[data-kind=coverage] summary').click();
      await button(coordinator,'Finalizar cobertura').click();
      await button(coordinator,'Confirmar fin de cobertura').click();
      await coordinator.locator('details[data-kind=coverage]').waitFor({state:'detached'});
      await route(promoter,detail,404);
      await coordinator.locator('details[data-kind=responsible] summary').click();
      await button(coordinator,'Sustituir responsable').click();
      await choose(coordinator,'targetPromoterId','Promotora QA A','Promotora QA A');
      await button(coordinator,'Confirmar sustitución').click();
      await coordinator.locator('details[data-kind=responsible] summary').filter({hasText:'Promotora QA A'}).waitFor();
      await route(promoter,detail);
      await route(alternate,detail,404);
      assert.equal(statusRows().filter(row=>row[2]==='1').length,1);
      assert.ok(statusRows().some(row=>row[0]===String(secondId)&&row[1]==='responsible'&&row[2]==='0'&&Number(row[3])>0));
      await shot(coordinator,'ROL-02-02-transferencia-trazable','[aria-labelledby="assignment-history-title"]');
      return {detalle:'Cobertura vigente otorga acceso, su cierre lo revoca y la sustitución revoca a la responsable anterior. MySQL conserva el historial y el vínculo con la nueva asignación.'};
    });

    if(select('ux')) await test('UX-01',async()=>{
      const samples=[];
      for(const [name,width,height] of [['telefono',360,800],['tableta',768,1024],['escritorio',1280,900]]){
        for(const [identifier,page,url] of [['Promotora',promoter,'/promoter/pharmacies'],['Coordinación',coordinator,'/coordinator']]){
          await page.setViewportSize({width,height});await route(page,url);
          const metrics=await page.evaluate(()=>{
            const h=document.querySelector('main h1');
            const input=document.querySelector('main input:not([type=hidden])');
            return {ancho:window.innerWidth,contenido:document.documentElement.scrollWidth,titulo:h?.textContent?.trim(),fuenteTitulo:h?getComputedStyle(h).fontSize:null,entradaAltura:input?.getBoundingClientRect().height??null,idioma:document.documentElement.lang};
          });
          assert.ok(metrics.contenido<=metrics.ancho,JSON.stringify(metrics));
          assert.ok(metrics.titulo);
          samples.push({perfil:identifier,vista:name,...metrics});
          await shot(page,'UX-01-'+name+'-'+(identifier==='Promotora'?'promotora':'coordinacion'));
        }
      }
      return {detalle:'Comprobación de desbordamiento, títulos y legibilidad visual en tres tamaños. Evaluación técnica sin participantes.',muestras:samples};
    });
  } finally {await browser.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
