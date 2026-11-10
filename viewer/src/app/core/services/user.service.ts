import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { CreateUserPayload, UpdateUserPayload, UserSummary } from '../models/user.model';

@Injectable({ providedIn: 'root' })
export class UserService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/v1/admin/users';

  listUsers(): Observable<UserSummary[]> {
    return this.http.get<UserSummary[]>(this.base);
  }

  createUser(payload: CreateUserPayload): Observable<UserSummary> {
    return this.http.post<UserSummary>(this.base, payload);
  }

  updateUser(id: string, payload: UpdateUserPayload): Observable<UserSummary> {
    return this.http.patch<UserSummary>(`${this.base}/${id}`, payload);
  }
}
