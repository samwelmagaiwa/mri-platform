import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { UserService } from '../../core/services/user.service';
import { UserSummary } from '../../core/models/user.model';

@Component({
  selector: 'app-admin',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './admin.component.html',
  styleUrl: './admin.component.scss',
})
export class AdminComponent implements OnInit {
  private readonly userService = inject(UserService);
  private readonly fb = inject(FormBuilder);

  readonly users = signal<UserSummary[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly successMsg = signal<string | null>(null);
  readonly showCreateForm = signal(false);
  readonly creating = signal(false);

  readonly availableRoles = ['ADMIN', 'RADIOLOGIST', 'TECHNICIAN', 'REFERRING_CLINICIAN'];

  readonly createForm = this.fb.nonNullable.group({
    username: ['', [Validators.required, Validators.maxLength(50)]],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(255)]],
    password: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(100)]],
    roles: [['RADIOLOGIST'] as string[]],
  });

  ngOnInit(): void {
    this.loadUsers();
  }

  loadUsers(): void {
    this.loading.set(true);
    this.error.set(null);
    this.userService.listUsers().subscribe({
      next: (list) => {
        this.users.set(list);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Failed to load users.');
        this.loading.set(false);
      },
    });
  }

  createUser(): void {
    if (this.createForm.invalid) return;
    this.creating.set(true);
    this.error.set(null);
    const { username, email, password, roles } = this.createForm.getRawValue();
    this.userService.createUser({ username, email, password, roles }).subscribe({
      next: (user) => {
        this.users.update((list) => [...list, user]);
        this.creating.set(false);
        this.showCreateForm.set(false);
        this.createForm.reset({ roles: ['RADIOLOGIST'] });
        this.successMsg.set(`User "${user.username}" created.`);
        setTimeout(() => this.successMsg.set(null), 4000);
      },
      error: (err) => {
        this.error.set(err.error?.error ?? 'Failed to create user.');
        this.creating.set(false);
      },
    });
  }

  toggleActive(user: UserSummary): void {
    const action = user.active ? 'deactivate' : 'activate';
    if (!confirm(`${action.charAt(0).toUpperCase() + action.slice(1)} user "${user.username}"?`))
      return;
    this.userService.updateUser(user.id, { active: !user.active }).subscribe({
      next: (updated) => {
        this.users.update((list) => list.map((u) => (u.id === updated.id ? updated : u)));
        this.successMsg.set(`User "${updated.username}" ${updated.active ? 'activated' : 'deactivated'}.`);
        setTimeout(() => this.successMsg.set(null), 3000);
      },
      error: (err) => this.error.set(err.error?.error ?? 'Failed to update user.'),
    });
  }

  toggleRole(role: string): void {
    const current = this.createForm.value.roles ?? [];
    const updated = current.includes(role)
      ? current.filter((r) => r !== role)
      : [...current, role];
    this.createForm.patchValue({ roles: updated });
  }

  isRoleSelected(role: string): boolean {
    return (this.createForm.value.roles ?? []).includes(role);
  }

  formatDate(dateStr: string): string {
    return new Date(dateStr).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  trackById(_: number, u: UserSummary): string {
    return u.id;
  }
}
