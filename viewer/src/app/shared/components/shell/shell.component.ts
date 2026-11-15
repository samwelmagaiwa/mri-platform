import { Component, inject, computed, signal, ViewChild } from '@angular/core';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { CommonModule } from '@angular/common';
import { MatSidenavModule, MatSidenav } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { MatDividerModule } from '@angular/material/divider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { AuthService } from '../../../core/auth/auth.service';

interface NavItem {
  label: string;
  icon: string;
  route: string;
}

@Component({
  selector: 'app-shell',
  standalone: true,
  imports: [
    CommonModule,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatSidenavModule,
    MatToolbarModule,
    MatIconModule,
    MatButtonModule,
    MatMenuModule,
    MatDividerModule,
    MatTooltipModule,
  ],
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.scss',
})
export class ShellComponent {
  private readonly auth = inject(AuthService);

  @ViewChild('sidenav') sidenav!: MatSidenav;

  readonly username = computed<string>(() => this.auth.currentUser()?.username ?? 'User');
  readonly userInitial = computed<string>(() => (this.auth.currentUser()?.username?.[0] ?? 'U').toUpperCase());
  readonly userRoles = computed<string[]>(() => this.auth.currentUser()?.roles ?? []);

  readonly sidenavOpen = signal(true);

  toggleSidenav(): void {
    this.sidenavOpen.update(v => !v);
  }

  logout(): void {
    this.auth.logout();
  }

  readonly navItems = computed<NavItem[]>(() => {
    const roles = this.userRoles();
    const items: NavItem[] = [
      { label: 'Worklist',    icon: 'list',          route: '/worklist' },
    ];
    if (roles.includes('ADMIN') || roles.includes('ML_ENGINEER')) {
      items.push({ label: 'AI Models',  icon: 'memory',        route: '/models' });
    }
    if (roles.includes('ADMIN') || roles.includes('TECHNICIAN')) {
      items.push({ label: 'Upload',     icon: 'cloud_upload',  route: '/upload' });
    }
    if (roles.includes('ADMIN')) {
      items.push(
        { label: 'User Admin',  icon: 'people',       route: '/admin' },
        { label: 'DICOM Nodes', icon: 'wifi',         route: '/dicom-nodes' },
        { label: 'Audit Log',   icon: 'assignment',   route: '/audit' },
      );
    }
    return items;
  });
}
