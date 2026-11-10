export interface UserSummary {
  id: string;
  username: string;
  email: string;
  active: boolean;
  roles: string[];
  createdAt: string;
}

export interface CreateUserPayload {
  username: string;
  email: string;
  password: string;
  roles: string[];
}

export interface UpdateUserPayload {
  active?: boolean;
  roles?: string[];
}
