
export async function onRequest({ request, env }) {
  if (!env.API_WORKER) {
    return new Response("API binding unavailable", {
      status: 503
    });
  }

  return env.API_WORKER.fetch(request);
}
