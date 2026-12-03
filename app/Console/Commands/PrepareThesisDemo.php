<?php

namespace App\Console\Commands;

use App\Models\AuditLog;
use App\Models\ChecklistItem;
use App\Models\Pharmacy;
use App\Models\PromoterReasonCategory;
use App\Models\User;
use App\Models\VisitReason;
use App\Services\AuditLogger;
use App\Services\OfficialVisitChecklist;
use App\Services\PharmacyAssignmentService;
use App\Services\PharmacyEditor;
use App\Services\PharmacyRequestReview;
use App\Services\PharmacyRequestService;
use App\Services\SchedulePlanner;
use App\Services\VisitRecorder;
use Carbon\Carbon;
use Carbon\CarbonImmutable;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use RuntimeException;
use Throwable;

class PrepareThesisDemo extends Command
{
    protected $signature = 'raven:thesis-demo {--apply : Aplicar; sin esta opción solo verifica} {--credentials= : JSON privado fuera del repositorio} {--year=2026 : Año de noviembre y diciembre}';

    protected $description = 'Datos ficticios de tesis, solo en una base dedicada raven_thesis_demo, sin borrar ni alterar datos existentes.';

    public const ACCOUNTS = [
        'admin.jurado@raven.test' => ['Administrador DEMO', 'admin'],
        'coordinadora.jurado@raven.test' => ['Coordinadora DEMO', 'coordinator'],
        'promotora01.jurado@raven.test' => ['Promotora 01 DEMO', 'promoter'],
        'promotora02.jurado@raven.test' => ['Promotora 02 DEMO', 'promoter'],
    ];

    public function handle(): int
    {
        $originalMutable = Carbon::getTestNow();
        $originalImmutable = CarbonImmutable::getTestNow();
        try {
            $database = str_replace('\\', '/', DB::connection()->getDatabaseName());
            if (! config('demo.enabled') || ! (preg_match('/^raven_thesis_demo(?:_[a-z0-9]+)?$/', $database)
                || (app()->environment('testing') && getenv('RAVEN_ISOLATED_MYSQL_TEST') === '1' && $database === 'raven_round1_isolated_test' && DB::connection()->getConfig('host') === '127.0.0.1' && (int) DB::connection()->getConfig('port') === 13329)
                || (DB::getDriverName() === 'sqlite' && (str_ends_with($database, '/thesis-demo.sqlite') || ($database === ':memory:' && app()->environment('testing')))))) {
                throw new RuntimeException('Bloqueado: habilite RAVEN_DEMO_ENABLED y use exclusivamente una base dedicada raven_thesis_demo (o thesis-demo.sqlite).');
            }
            if (Pharmacy::whereNull('source_reference')->orWhere('source_reference', 'not like', 'THESIS-DEMO-%')->exists()
                || User::whereNotIn('email', array_keys(self::ACCOUNTS))->exists()) {
                throw new RuntimeException('Bloqueado: la base contiene cuentas o establecimientos ajenos a esta demostración.');
            }
            $year = filter_var($this->option('year'), FILTER_VALIDATE_INT);
            if (! $year || $year < 2026 || $year > 2100) {
                throw new RuntimeException('Año inválido.');
            }
            if (! $this->option('apply')) {
                $this->info('SIMULACIÓN: 4 cuentas, 12 establecimientos, 6 cronogramas noviembre/diciembre/enero, visitas, checklist, solicitudes y auditoría. Sin escrituras.');

                return self::SUCCESS;
            }
            $file = (string) $this->option('credentials');
            $resolved = realpath($file);
            $base = str_replace('\\', '/', realpath(base_path())).'/';
            if (! $resolved || str_starts_with(strtolower(str_replace('\\', '/', $resolved)), strtolower($base))) {
                throw new RuntimeException('Indique un JSON privado existente fuera del repositorio.');
            }
            $passwords = json_decode(file_get_contents($resolved), true, 512, JSON_THROW_ON_ERROR);
            foreach (self::ACCOUNTS as $email => [$name, $role]) {
                if (! is_string($passwords[$email] ?? null) || strlen($passwords[$email]) < 16) {
                    throw new RuntimeException('Falta una contraseña exclusiva de al menos 16 caracteres.');
                }
                $existing = User::where('email', $email)->first();
                if ($existing && ($existing->name !== $name || $existing->role->value !== $role || ! $existing->is_active || ! Hash::check($passwords[$email], $existing->password))) {
                    throw new RuntimeException('Conflicto en una cuenta demo existente; no se sobrescribió.');
                }
            }
            if (count(array_unique(array_intersect_key($passwords, self::ACCOUNTS))) !== 4) {
                throw new RuntimeException('Cada cuenta debe tener una contraseña diferente.');
            }
            DB::transaction(function () use ($passwords, $year): void {
                if (AuditLog::where('action', 'thesis_demo.completed')->exists()) {
                    $this->info('Demostración ya preparada: no se modificó ningún registro ni contraseña.');

                    return;
                }
                $users = [];
                foreach (self::ACCOUNTS as $email => [$name, $role]) {
                    $users[] = User::firstOrCreate(['email' => $email], ['name' => $name, 'role' => $role, 'is_active' => true, 'password' => $passwords[$email]]);
                }
                [$admin, $coordinator, $one, $two] = $users;
                $this->clock("$year-11-01 12:00:00");
                foreach (OfficialVisitChecklist::ITEMS as $i => [$name]) {
                    ChecklistItem::firstOrCreate(['name' => $name], ['is_active' => true, 'sort_order' => ($i + 1) * 10]);
                }
                $reason = VisitReason::firstOrCreate(['name' => 'Establecimiento cerrado'], ['is_active' => true, 'sort_order' => 10, 'requires_explanation' => false]);
                foreach (['visit_objective' => 'Seguimiento comercial', 'request_alta' => 'Nuevo establecimiento identificado', 'request_baja' => 'Cierre del establecimiento'] as $domain => $name) {
                    PromoterReasonCategory::firstOrCreate(['domain' => $domain, 'code' => 'thesis_demo'], ['name' => $name, 'is_active' => true, 'is_provisional' => true, 'is_other' => false, 'sort_order' => 10]);
                }
                $assign = app(PharmacyAssignmentService::class);
                $sites = [];
                for ($i = 1; $i <= 12; $i++) {
                    $site = Pharmacy::firstOrCreate(['source_reference' => sprintf('THESIS-DEMO-%02d', $i)], [
                        'name' => sprintf('DEMO Farmacia Horizonte %02d', $i), 'department' => 'Managua', 'city' => 'Managua',
                        'address' => "Dirección ficticia para demostración, sector $i, módulo $i.", 'client_type' => 'FARMACIA INDEPENDIENTE',
                        'category' => ['A', 'AA', 'AAA'][$i % 3], 'frequency' => ($i % 4) + 1, 'is_active' => true,
                    ]);
                    $sites[] = $site;
                    if ($i <= 10) {
                        $assign->assignMany($coordinator, [$site->id], $i <= 5 ? $one : $two);
                    }
                }
                $assign->assignMany($coordinator, [$sites[0]->id], $two);
                $relation = $sites[9]->assignments()->where('promoter_id', $two->id)->firstOrFail();
                $assign->replace($coordinator, $sites[9]->id, $relation->id, $one);
                app(PharmacyEditor::class)->update($sites[0]->id, $one, ['address' => 'Dirección ficticia actualizada para demostrar trazabilidad, sector 1, módulo 1.']);
                $planner = app(SchedulePlanner::class);
                foreach ([$one, $two] as $person) {
                    foreach ([[$year, 11], [$year, 12], [$year + 1, 1]] as [$y, $month]) {
                        $this->clock(sprintf('%d-%02d-01 12:00:00', $y, $month));
                        $schedule = $planner->create($person, $y, $month);
                        $activities = [];
                        foreach ([2, 3, 8, 12, 18, 24] as $i => $day) {
                            $site = $sites[($person->is($one) ? 0 : 5) + $i % 4];
                            $activities[] = $planner->addActivity($person, $schedule->id, ['activity_type' => 'VISITA', 'pharmacy_id' => $site->id, 'scheduled_date' => sprintf('%d-%02d-%02d', $y, $month, $day), 'notes' => 'Actividad ficticia de demostración.']);
                        }
                        $planner->addActivity($person, $schedule->id, ['activity_type' => 'REUNION', 'scheduled_date' => sprintf('%d-%02d-15', $y, $month), 'notes' => 'Reunión DEMO de seguimiento.']);
                        if ($month !== 1) {
                            $planner->submit($person, $schedule->id);
                            $this->clock(sprintf('%d-%02d-02 12:00:00', $y, $month));
                            app(VisitRecorder::class)->register($person, ['idempotency_key' => (string) Str::uuid(), 'status' => 'REALIZADA', 'planned_activity_id' => $activities[0]->id, 'latitude' => 12.1364, 'longitude' => -86.2514, 'notes' => 'Visita ficticia; coordenadas ilustrativas del centro de Managua.', 'checklist' => ChecklistItem::active()->pluck('id')->mapWithKeys(fn ($id) => [$id => true])->all()]);
                            $planner->reschedule($person, $activities[1]->id, sprintf('%d-%02d-05', $y, $month), $reason->id, 'Reprogramación ficticia de demostración.');
                        }
                    }
                }
                $this->clock("$year-12-02 12:00:00");
                $service = app(PharmacyRequestService::class);
                foreach (['pending', 'approved', 'rejected'] as $i => $status) {
                    $request = $service->submitAlta($one, ['name' => 'DEMO Solicitud '.($i + 1), 'department' => 'Managua', 'city' => 'Managua', 'address' => 'Ubicación ficticia de demostración.', 'reason' => 'Solicitud ficticia para evaluación del jurado.', 'reason_category_id' => PromoterReasonCategory::where('domain', 'request_alta')->firstOrFail()->id]);
                    if ($status === 'approved') {
                        $request = app(PharmacyRequestReview::class)->approve($coordinator, $request->id);
                        $request->pharmacy->update(['source_reference' => 'THESIS-DEMO-ALTA']);
                    } elseif ($status === 'rejected') {
                        app(PharmacyRequestReview::class)->reject($coordinator, $request->id, 'Rechazo ficticio para mostrar el historial.');
                    }
                }
                $service->submitBaja($two, $sites[6]->id, 'Solicitud ficticia de baja para revisión.', PromoterReasonCategory::where('domain', 'request_baja')->firstOrFail()->id);
                app(AuditLogger::class)->record($admin, 'thesis_demo.completed', $admin, ['year' => $year, 'fictional' => true]);
                $this->info('Demostración preparada. Contraseñas conservadas únicamente en el archivo privado indicado.');
            });

            return self::SUCCESS;
        } catch (Throwable $e) {
            $this->error($e instanceof ValidationException ? json_encode($e->errors(), JSON_UNESCAPED_UNICODE) : $e->getMessage());

            return self::FAILURE;
        } finally {
            Carbon::setTestNow($originalMutable);
            CarbonImmutable::setTestNow($originalImmutable);
        }
    }

    private function clock(string $date): void
    {
        Carbon::setTestNow(CarbonImmutable::parse($date, 'UTC'));
        CarbonImmutable::setTestNow(CarbonImmutable::parse($date, 'UTC'));
    }
}
