// Only API routes reach this Pages Function. A service binding preserves the
// origin and request body. All AI credentials stay on the existing Worker.
const routes=new Map([
  ["/api/replay-ai/status","GET"],
  ["/api/replay-ai/ask","POST"],
  ["/api/replay-ai/debug","POST"]
]);
const error=(status,message)=>Response.json({error:message},{status,headers:{
  "Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin"
}});

export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(!url.pathname.startsWith("/api/"))return env.ASSETS.fetch(request);
    if(routes.get(url.pathname)!==request.method || url.search)
      return error(404,"Unknown replay request.");
    if(url.origin!=="https://"+env.PUBLIC_HOST ||
       (request.method==="POST" && request.headers.get("Origin")!==url.origin) ||
       (request.headers.has("Sec-Fetch-Site") && request.headers.get("Sec-Fetch-Site")!=="same-origin"))
      return error(403,"Open the published replay to use this feature.");
    try{return await env.REPLAY.fetch(request);}
    catch{return error(503,"The service is unavailable. Try Local AI.");}
  }
};
