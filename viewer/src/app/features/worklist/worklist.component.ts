import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-worklist',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="worklist-page">
      <h2>Worklist</h2>
      <p class="note">Worklist implementation — Phase 1 (T1-12, T1-13)</p>
    </div>
  `,
  styles: [`
    .worklist-page { padding: 2rem; }
    .note { color: #888; font-size: 12px; }
  `],
})
export class WorklistComponent {}
