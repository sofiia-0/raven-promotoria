<?php

namespace Tests\Feature;

use App\Console\Commands\PrepareThesisDemo;
use App\Models\ActivityReschedule;
use App\Models\MonthlySchedule;
use App\Models\Pharmacy;
use App\Models\PharmacyRequest;
use App\Models\User;
use App\Models\Visit;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class ThesisDemoTest extends TestCase
{
    use RefreshDatabase;

    public function test_demo_is_explicit_and_never_touches_an_operational_catalog(): void
    {
        $this->artisan('raven:thesis-demo')->assertExitCode(1);
        config(['demo.enabled' => true]);
        $this->artisan('raven:thesis-demo')->assertExitCode(0);
        $this->assertDatabaseCount('users', 0);
        Pharmacy::factory()->create();
        $this->artisan('raven:thesis-demo', ['--apply' => true])->assertExitCode(1);
        $this->assertDatabaseCount('users', 0);
        $this->assertDatabaseCount('pharmacies', 1);
    }

    public function test_demo_is_idempotent_and_all_roles_can_access_their_modules(): void
    {
        config(['demo.enabled' => true]);
        $file = tempnam(sys_get_temp_dir(), 'raven-thesis-');
        $credentials = [];
        foreach (array_keys(PrepareThesisDemo::ACCOUNTS) as $i => $email) {
            $credentials[$email] = 'Only-for-testing-Password-'.$i;
        }
        file_put_contents($file, json_encode($credentials));
        try {
            $code = Artisan::call('raven:thesis-demo', ['--apply' => true, '--credentials' => $file]);
            $this->assertSame(0, $code, Artisan::output());
            $counts = [User::count(), Pharmacy::count(), Visit::count(), MonthlySchedule::count(), ActivityReschedule::count(), PharmacyRequest::count()];
            $this->assertSame([4, 13, 4, 6, 4, 4], $counts);
            $code = Artisan::call('raven:thesis-demo', ['--apply' => true, '--credentials' => $file]);
            $this->assertSame(0, $code, Artisan::output());
            $this->assertSame($counts, [User::count(), Pharmacy::count(), Visit::count(), MonthlySchedule::count(), ActivityReschedule::count(), PharmacyRequest::count()]);
            foreach (User::all() as $person) {
                $this->assertTrue(Hash::check($credentials[$person->email], $person->password));
                $paths = match ($person->role->value) {
                    'admin' => ['/admin/users'],
                    'coordinator' => ['/coordinator', '/coordinator/assignments', '/coordinator/requests', '/coordinator/schedules', '/coordinator/visits'],
                    default => ['/promoter', '/promoter/pharmacies', '/promoter/requests', '/promoter/planning', '/promoter/visits'],
                };
                foreach ($paths as $path) {
                    $this->actingAs($person)->get($path)->assertOk();
                }
                if ($person->role->value === 'promoter') {
                    $this->get('/coordinator')->assertForbidden();
                }
            }
        } finally {
            unlink($file);
        }
    }
}
