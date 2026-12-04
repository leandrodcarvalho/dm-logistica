// Cloudflare Pages Function: todas as rotas /api/* caem aqui.
import { handle } from "../../server/app.js";

export const onRequest = ({ request, env }) => handle(request, env);
