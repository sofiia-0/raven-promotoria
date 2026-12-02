<?php

use App\Enums\UserRole;
use App\Models\Pharmacy;
use App\Models\PharmacyAssignment;
use App\Models\PromoterReasonCategory;
use App\Models\User;
use Database\Seeders\VisitCatalogSeeder;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

require getcwd().'/vendor/autoload.php';
$app = require getcwd().'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$identity = DB::selectOne('SELECT DATABASE() AS db, @@port AS port, @@datadir AS directory');
$target = realpath(getenv('RAVEN_BROWSER_DATA_DIR') ?: __DIR__.'/mysql');
$normalize = static fn (string $path): string => strtolower(rtrim(str_replace('\\', '/', $path), '/'));
if (! $app->environment('testing') || $identity->db !== 'raven_defensa_browser'
    || (int) $identity->port !== 13329 || ! $target || $normalize($identity->directory) !== $normalize($target)) {
    throw new RuntimeException('Se requiere el ambiente MySQL aislado de navegador.');
}

(new VisitCatalogSeeder)->run();
PromoterReasonCategory::firstOrCreate(['domain' => 'visit_objective', 'code' => 'commercial_followup'], [
    'name' => 'Seguimiento comercial', 'is_active' => true, 'is_provisional' => true, 'is_other' => false, 'sort_order' => 10,
]);

foreach ([
    'admin' => ['Administración QA', UserRole::ADMIN],
    'coordinacion' => ['Coordinación QA', UserRole::COORDINATOR],
    'promotora' => ['Promotora QA A', UserRole::PROMOTER],
    'promotora-b' => ['Promotora QA B', UserRole::PROMOTER],
] as $id => [$name, $role]) {
    $users[$id] = User::query()->where('email', $id.'@defensa.test')->first()
        ?? User::factory()->create(['name' => $name, 'email' => $id.'@defensa.test', 'role' => $role, 'is_active' => true]);
}

foreach ([
    'Farmacia Demo Plan' => ['promotora'],
    'Farmacia Demo Campo' => ['promotora', 'promotora-b'],
    'Farmacia Demo Transferencia' => ['promotora-b'],
] as $name => $owners) {
    $pharmacy = Pharmacy::query()->where('name', $name)->first()
        ?? Pharmacy::factory()->create([
            'name' => $name, 'city' => 'Managua', 'department' => 'Managua',
            'category' => 'A', 'client_type' => 'FARMACIA INDEPENDIENTE',
            'neighborhood' => 'Barrio Demo', 'address' => 'Dirección sintética para la prueba', 'phone' => null,
        ]);
    foreach ($owners as $owner) {
        if (! PharmacyAssignment::where('pharmacy_id', $pharmacy->id)->where('promoter_id', $users[$owner]->id)->exists()) {
            PharmacyAssignment::factory()->create(['pharmacy_id' => $pharmacy->id, 'promoter_id' => $users[$owner]->id]);
        }
    }
}
echo "Fixtures sintéticos instalados en raven_defensa_browser.\n";
