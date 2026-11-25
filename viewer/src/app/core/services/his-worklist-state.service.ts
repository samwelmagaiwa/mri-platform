import { Injectable, computed, signal } from '@angular/core';
import { HisWorklistItem } from '../models/study.model';

/**
 * Shared singleton that holds the most-recently-loaded Jeeva HIS worklist.
 * The WorklistComponent sets `items` after every successful fetch.
 * The ShellComponent reads `pendingByCode` to show per-modality badge counts.
 */
@Injectable({ providedIn: 'root' })
export class HisWorklistStateService {
  /** Full list of HIS items for today (set by the worklist). */
  readonly items = signal<HisWorklistItem[]>([]);

  /**
   * Map: DICOM modality code → count of orders still needing attention
   * (orderStatus = Pending or Accepted). Reacts instantly when items changes.
   */
  readonly pendingByCode = computed(() => {
    const counts = new Map<string, number>();
    for (const item of this.items()) {
      if (item.orderStatus === 'P' || item.orderStatus === 'A') {
        counts.set(item.modality, (counts.get(item.modality) ?? 0) + 1);
      }
    }
    return counts;
  });
}
