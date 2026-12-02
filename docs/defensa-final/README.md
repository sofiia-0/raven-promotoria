# Verificación para defensa final

La revisión 5f9a85a incorpora la asertividad al tablero de Coordinación. El indicador cuenta las visitas realizadas vinculadas a actividades del plan sobre todas las realizadas en el mes de ejecución de Managua. El cálculo utiliza los mismos filtros de promotora, departamento y categoría que el tablero. Las visitas fuera del plan solo cuentan en el denominador. Una reprogramación conserva el vínculo. Los intentos no realizados quedan excluidos y cada registro realizado cuenta una sola vez. El tablero muestra un guion cuando no existen visitas realizadas.

## Suite automatizada

`php vendor/bin/phpunit --do-not-cache-result --log-junit resultado.xml`

El arranque del repositorio verifica SQLite en memoria por defecto. Para MySQL exige una instancia aislada, el puerto 13329, el esquema `raven_round1_isolated_test` y su directorio de datos comprobable. Las variables están documentadas en `bootstrap/testing.php`. Los dos motores omitieron únicamente casos específicos del motor alternativo.

## Navegador y MySQL

1. Crear una instancia desechable de MySQL 8.4 en loopback en el puerto 13329, con un directorio de datos nuevo y verificable. Crear el esquema vacío `raven_defensa_browser`.
2. Ejecutar la aplicación con `APP_ENV=testing`, `APP_URL=http://127.0.0.1:8031`, `DB_CONNECTION=mysql`, `DB_HOST=127.0.0.1`, `DB_PORT=13329` y `DB_DATABASE=raven_defensa_browser`. Usar un APP_KEY de prueba, correo en memoria, sesiones y almacenamiento separados. Verificar el esquema efectivo antes de migrar.
3. Desde la raíz del proyecto, ejecutar las migraciones del esquema aislado y después `php docs/defensa-final/browser-fixtures.php`. Completar `RAVEN_BROWSER_DATA_DIR` con la ruta absoluta del directorio de la instancia aislada. El script rechaza un esquema, puerto, ambiente o directorio distinto. Carga solo catálogos y fixtures ficticios.
4. Servir la aplicación de prueba en loopback en el puerto 8031. Configurar `RAVEN_MYSQL` con la ruta de mysql.exe, `RAVEN_PLAYWRIGHT` con la ruta del paquete Playwright, `RAVEN_EVIDENCE_DIR` con la ruta de salida y `RAVEN_BROWSER_REVISION` con el commit servido. La instancia desechable de esta ejecución se inicializó sin contraseña con root restringido a loopback.
5. Ejecutar `node docs/defensa-final/browser-audit.cjs`. Se pueden seleccionar casos con los argumentos `pv01 pv02 pv03 metricas permisos asignaciones ux`. PV-02 y MET-01 requieren los datos generados por los flujos anteriores. Usar un esquema nuevo para repetir todo el recorrido.

El navegador bloquea las peticiones a orígenes externos. La emulación entrega coordenadas sintéticas y dimensiones de tableta. La verificación de la señal GPS física y las sesiones formales con participantes requieren un dispositivo y usuarias reales.

## Controles de cálculo

| Datos controlados | Resultado esperado |
|---|---|
| Dos actividades de promotoras distintas para una ubicación compartida. Tres visitas realizadas, una vinculada. | Cobertura 1/1, cumplimiento 1/2, asertividad 1/3. |
| Ausencia de visitas realizadas. | Asertividad no disponible. |
| Visitas realizadas fuera del plan durante el período. | Asertividad 0 %. |
| Intento fallido y realización después de reprogramar. | Solo la visita realizada cuenta en el mes de ejecución. |
| Recorrido con una visita planificada y otra fuera de plan. | Asertividad 1/2, equivalente a 50,0 %. |
