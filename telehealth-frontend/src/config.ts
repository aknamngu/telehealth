// One origin by default: Vite forwards /api and /socket.io to NestJS.
export const API_URL = (import.meta.env.VITE_API_URL?.trim() || '/api').replace(/\/$/, '');
export const SOCKET_URL = import.meta.env.VITE_SOCKET_URL?.trim() || window.location.origin;
