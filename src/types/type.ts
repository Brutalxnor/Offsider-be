export interface User {
  user: {
    id: string;
    email: string;
    email_verified: boolean;
    full_name: string;
    phone_verified: boolean;
    role: string;
    last_sign_in_at: string;
    created_at: string;
    updated_at: string;
    identities: Identity[];
    is_anonymous: boolean;
    user_metadata: {
      email: string;
      email_verified: boolean;
      full_name: string;
      phone_verified: boolean;
      role: string;
    };
  };
}

interface Identity {
  id: string;
  email: string;
  identity_data: {
    email: string;
    email_verified: boolean;
    full_name: string;
    phone_verified: boolean;
    role: string;
  };
  last_sign_in_at: string;
}

export interface Profile {
  created_at: string;
  email: string;
  full_name: string;
  id: string;
  role: string;
  updated_at: string;
}
