// Server-side role checking utilities for API routes
// Use this in API routes instead of checking profile?.role directly

export interface ServerRoleContext {
    primaryRole: string | null;
    additionalRoles: string[];
}

/**
 * Extract role context from a profile record
 */
export function getServerRoleContext(profile: { role?: string; additional_roles?: string[] } | null): ServerRoleContext {
    return {
        primaryRole: profile?.role || null,
        additionalRoles: Array.isArray(profile?.additional_roles) ? profile.additional_roles : [],
    };
}

/**
 * Get all roles (primary + additional) for a user
 */
export function getAllServerRoles(ctx: ServerRoleContext): string[] {
    const roles: string[] = [];
    if (ctx.primaryRole) roles.push(ctx.primaryRole);
    return [...roles, ...ctx.additionalRoles];
}

/**
 * Check if user has a specific role in primary OR additional roles
 */
export function hasServerRole(profile: { role?: string; additional_roles?: string[] } | null, role: string): boolean {
    const ctx = getServerRoleContext(profile);
    return getAllServerRoles(ctx).includes(role);
}

/**
 * Check if user has ANY of the specified roles
 */
export function hasAnyServerRole(profile: { role?: string; additional_roles?: string[] } | null, roles: string[]): boolean {
    const ctx = getServerRoleContext(profile);
    const userRoles = getAllServerRoles(ctx);
    return roles.some(role => userRoles.includes(role));
}

/**
 * Check if user is admin (in any role position)
 */
export function isServerAdmin(profile: { role?: string; additional_roles?: string[] } | null): boolean {
    return hasServerRole(profile, 'admin');
}

/**
 * Check if user is HR (admin or hr in any role position)
 */
export function isServerHR(profile: { role?: string; additional_roles?: string[] } | null): boolean {
    return hasAnyServerRole(profile, ['admin', 'hr']);
}

/**
 * Check if user has sales access (admin, sales, or sales_specialist)
 */
export function isServerGraphicDesigner(profile: { role?: string; additional_roles?: string[] } | null): boolean {
    return hasServerRole(profile, 'graphic_designer');
}
