import { Component, inject, computed } from '@angular/core';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../../core/auth/auth.service';

interface NavItem {
  label: string;
  icon: string;
  route: string;
  roles?: string[];
}

@Component({
  selector: 'app-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, CommonModule],
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.scss',
})
export class ShellComponent {
  private readonly auth = inject(AuthService);

  readonly navItems: NavItem[] = [
    { label: 'Worklist', icon: '◈', route: '/worklist' },
    { label: 'Models', icon: '🧠', route: '/models', roles: ['ADMIN', 'ML_ENGINEER'] },
    { label: 'Admin', icon: '⚙', route: '/admin', roles: ['ADMIN'] },
    { label: 'Audit Log', icon: '📋', route: '/audit', roles: ['ADMIN'] },
  ];

  readonly userRoles = computed<string[]>(
    () => this.auth.currentUser()?.roles ?? []
  );

  readonly username = computed<string>(
    () => this.auth.currentUser()?.username ?? 'User'
  );

  readonly visibleItems = computed(() =>
    this.navItems.filter(
      (item) =>
        !item.roles || item.roles.some((r) => this.userRoles().includes(r))
    )
  );

  logout(): void {
    this.auth.logout();
  }
}
