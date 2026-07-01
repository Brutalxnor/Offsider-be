
// Leads Management  
export type LeadType = 'facebook' | 'whatsapp' | 'website' | 'linkedin' | 'referral' | 'cold_call' | 'other';
export type LeadStatus = 'new' | 'contacted' | 'qualified' | 'proposal_sent' | 'negotiation' | 'won' | 'lost';
export type LeadPriority = 'low' | 'medium' | 'high';

export interface LeadCategory {
    id: string;
    name: string;
    slug: string;
    sort_order: number;
    is_default: boolean;
    created_at?: string;
    updated_at?: string;
}

export interface Lead {
    id: string;
    lead_name: string;
    phone_number: string;
    lead_type: LeadType;
    category_id: string;
    status: LeadStatus;
    assigned_to: string;
    notes?: string | null;
    created_at: string;
    updated_at: string;
    last_contacted_at?: string | null;
    category?: LeadCategory;
    assigned_user?: {
        id: string;
        full_name: string;
        email: string;
        avatar_url?: string | null;
    };
    appointments?: {
        id: string;
        appointment_date: string;
        status: string;
        title: string;
    }[];
}

export interface LeadAppointment {
    id: string;
    lead_id: string;
    title: string;
    appointment_date: string;
    status: 'scheduled' | 'completed' | 'missed' | 'cancelled';
    notes?: string | null;
    outcome?: string | null;
    notification_sent?: boolean;
    created_by?: string;
    created_at: string;
    updated_at: string;

}
