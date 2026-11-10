import { Component, inject, computed, OnInit, OnDestroy } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { CommonModule } from '@angular/common';
import { Subscription, filter } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';

// ── Nebular ──────────────────────────────────────────────────────────────────
import {
  NbLayoutModule,
  NbSidebarModule,
  NbMenuModule,
  NbMenuService,
  NbContextMenuModule,
  NbActionsModule,
  NbButtonModule,
  NbIconModule,
  NbUserModule,
  NbMenuItem,
} from '@nebular/theme';

@Component({
  selector: 'app-shell',
  standalone: true,
  imports: [
    RouterOutlet,
    CommonModule,
    // Nebular layout pieces
    NbLayoutModule,
    NbSidebarModule,
    NbMenuModule,
    NbContextMenuModule,
    NbActionsModule,
    NbButtonModule,
    NbIconModule,
    NbUserModule,
  ],
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.scss',
})
export class ShellComponent implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly menuService = inject(NbMenuService);
  private menuSub?: Subscription;

  readonly username = computed<string>(() => this.auth.currentUser()?.username ?? 'User');
  readonly userRoles = computed<string[]>(() => this.auth.currentUser()?.roles ?? []);

  /** Context-menu items on the user avatar */
  readonly userMenu: NbMenuItem[] = [
    { title: 'Change Password', icon: 'lock-outline', link: '/change-password' },
    { title: 'Sign Out',        icon: 'log-out-outline' },
  ];

  /** Sidebar nav items — Nebular NbMenuModule format */
  items: NbMenuItem[] = [];

  ngOnInit(): void {
    const roles = this.userRoles();
    this.items = [
      {
        title: 'Worklist',
        icon:  'list-outline',
        link:  '/worklist',
        home:  true,
      },
      ...(roles.includes('ADMIN') || roles.includes('ML_ENGINEER')
        ? [{ title: 'AI Models', icon: 'hard-drive-outline', link: '/models' }]
        : []),
      ...(roles.includes('ADMIN')
        ? [
            { title: 'User Admin', icon: 'people-outline',   link: '/admin' },
            { title: 'Audit Log',  icon: 'clipboard-outline', link: '/audit' },
          ]
        : []),
    ];

    this.menuSub = this.menuService.onItemClick()
      .pipe(filter(({ tag }) => tag === 'user-context-menu'))
      .subscribe(({ item }) => {
        if (item.title === 'Sign Out') {
          this.auth.logout();
        }
      });
  }

  ngOnDestroy(): void {
    this.menuSub?.unsubscribe();
  }
}
