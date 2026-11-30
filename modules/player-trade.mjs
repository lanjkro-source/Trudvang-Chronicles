
import {blankTradeOffer,checkTradeOffer,commitTrade,sharedTradeScene,tradeActor,tradeActorName,visibleTradeOffer} from "./trade-inventory.mjs";

const namespace = "trudvang-chronicles.trade.";
const queries = {
  command:namespace+"command",
  invite:namespace+"invite",
  verify:namespace+"verify",
  state:namespace+"state"
};
const inviteTimeout=90_000, resultLifetime=15*60_000;
const pendingRequests=new Map(), sessions=new Map(), links=new Map();

const endpoint = (user,query,payload,timeout=10_000) => user.id===game.user.id
  ? CONFIG.queries[query](payload) : user.query(query,payload,{timeout});
const authority = () => game.users.activeGM;
const byId = id => game.users.get(id);
const tradeKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,"0")).join("");
const invalid = status => ({status});

function view(session,side) {
  return {id:session.id,revision:session.revision,version:session.version,status:session.status,error:session.error,
    own:publicSide(side),other:publicSide(session.sides.find(entry=>entry!==side))};
}

function publicSide(side) {
  return {userId:side.userId,actorUuid:side.actorUuid,actorName:side.actorName,
    approved:side.approved,offer:visibleTradeOffer(side.offer)};
}

function touch(session) {
  session.updatedAt=Date.now();
  session.version++;
}

function broadcast(session,except) {
  for (const side of session.sides) {
    if (side.userId===except) continue;
    const user=byId(side.userId);
    if (!user?.active) continue;
    const payload={authorityId:session.authorityId,key:side.key,state:view(session,side)};
    void Promise.resolve().then(()=>endpoint(user,queries.state,payload)).catch(error=>console.error("Trudvang | Trade update could not be delivered",error));
  }
}

function newSide(user,actor) {
  return {userId:user.id,key:tradeKey(),actorUuid:actor?.uuid,actorName:tradeActorName(actor),offer:blankTradeOffer(),approved:false};
}

function reapSessions() {
  for (const [id,session] of sessions) {
    if (["completed","cancelled"].includes(session.status) && Date.now()-session.updatedAt>resultLifetime) sessions.delete(id);
  }
}

export function onTradeUserDisconnected(user,onState) {
  for (const session of sessions.values()) {
    if (session.status!=="open" || !session.sides.some(side=>side.userId===user.id)) continue;
    session.status="cancelled";
    touch(session);
    broadcast(session,user.id);
  }
  for (const link of links.values()) {
    if (link.authorityId!==user.id) continue;
    if (link.state) acceptView(link,{...link.state,version:link.state.version+1,status:"cancelled"},onState);
    else links.delete(link.id);
  }
}

async function inviteOnAuthority({senderId,userId,actorUuid,sceneId,challenge}) {
  reapSessions();
  const user=byId(userId),sender=byId(senderId);
  if (!user?.active || !sender?.active || sender===user || !challenge) return invalid("unavailable");
  const matches=await endpoint(sender,queries.verify,{purpose:"request",senderId,userId,actorUuid,sceneId,challenge});
  if (!matches) return invalid("unavailable");
  const scene=sharedTradeScene(sceneId,sender,user);
  if (!scene) return invalid("sceneMismatch");
  const actor=tradeActor(sender,scene,actorUuid);
  if (!actor) return invalid("actorUnavailable");
  if ([...sessions.values()].some(session=>["invited","open"].includes(session.status)
    && session.sides.some(side=>side.userId===userId) && session.sides.some(side=>side.userId===senderId))) return invalid("busy");
  const left=newSide(sender,actor),right=newSide(user);
  const session={id:tradeKey(),authorityId:game.user.id,sceneId,sides:[left,right],status:"invited",revision:0,version:0,
    updatedAt:Date.now(),queue:Promise.resolve()};
  sessions.set(session.id,session);
  try {
    const response=await endpoint(user,queries.invite,{id:session.id,key:right.key,authorityId:session.authorityId,
      senderId,sceneId,actorUuid:actor.uuid,actorName:left.actorName},inviteTimeout);
    if (!response?.actorUuid) return invalid("declined");
    const currentScene=sharedTradeScene(sceneId,sender,user);
    if (!currentScene) return invalid("sceneMismatch");
    const recipient=tradeActor(user,currentScene,response.actorUuid);
    const source=tradeActor(sender,currentScene,actorUuid);
    if (!recipient || !source || recipient.uuid===source.uuid) return invalid("actorUnavailable");
    if (!sender.active || !user.active || authority()?.id!==session.authorityId) return invalid("changed");
    right.actorUuid=recipient.uuid;
    right.actorName=tradeActorName(recipient);
    session.status="open";
    touch(session);
    broadcast(session,senderId);
    return {status:"open",id:session.id,key:left.key,state:view(session,left)};
  } catch (error) {
    console.error("Trudvang | Trade invitation failed",error);
    return invalid("unavailable");
  } finally {
    if (session.status==="invited") {
      session.status="cancelled";
      touch(session);
      broadcast(session,senderId);
      sessions.delete(session.id);
    }
  }
}

function authenticatedSide(session,request) {
  return session?.sides.find(side=>side.key===request.key);
}

async function updateOnAuthority(session,side,request) {
  const other=session.sides.find(entry=>entry!==side);
  if (request.action==="read" || session.status!=="open") return view(session,side);
  if (request.action==="cancel" || !byId(side.userId)?.active || !byId(other.userId)?.active) {
    session.status="cancelled";
  } else {
    if (request.action!=="offer" && request.revision!==session.revision) return {...view(session,side),error:"revised"};
    const user=byId(side.userId),otherUser=byId(other.userId);
    const scene=sharedTradeScene(session.sceneId,user,otherUser);
    if (!scene) return {...view(session,side),error:"sceneMismatch"};
    const actor=tradeActor(user,scene,side.actorUuid);
    if (!actor || !tradeActor(otherUser,scene,other.actorUuid)) return {...view(session,side),error:"actorUnavailable"};
    if (request.action==="offer") {
      const offer=checkTradeOffer(actor,request.offer);
      if (!offer) return {...view(session,side),error:"invalidOffer"};
      side.offer=offer;
      session.revision++;
      session.sides.forEach(entry=>{entry.approved=false;});
    } else if (request.action==="approve") {
      if (session.sides.every(entry=>!entry.offer.items.length && !Object.values(entry.offer.coins).some(Boolean))) {
        return {...view(session,side),error:"empty"};
      }
      side.approved=true;
      if (other.approved) {
        session.status="committing";
        const outcome=await commitTrade(session.sides,session.sceneId).catch(error=>{
          console.error("Trudvang | Trade validation failed",error);
          return "failed";
        });
        session.status=outcome==="completed" ? outcome : "open";
        if (session.status==="open") {
          session.sides.forEach(entry=>{entry.approved=false;});
          session.error=outcome;
        }
      }
    } else if (request.action==="retract") {
      side.approved=false;
    } else return invalid("unavailable");
  }
  touch(session);
  const result=view(session,side);
  broadcast(session,side.userId);
  session.error=undefined;
  return result;
}

async function onAuthority(request={}) {
  if (!request || !game.user.isGM || authority()?.id!==game.user.id) return invalid("unavailable");
  if (request.action==="invite") return inviteOnAuthority(request);
  reapSessions();
  const session=sessions.get(request.id),side=authenticatedSide(session,request);
  if (!side) return invalid("unavailable");
  if (request.action==="verifyInvitation") return session.status==="invited" && side===session.sides[1];
  const task=()=>updateOnAuthority(session,side,request);
  const response=session.queue.then(task,task);
  session.queue=response;
  return response;
}

function acceptView(link,state,onState) {
  if (!state?.own || state.own.userId!==game.user.id || (link.state && state.version<=link.state.version)) return;
  link.state=state;
  onState(state);
  if (["completed","cancelled"].includes(state.status)) links.delete(state.id);
}

export function registerTradeQueries({chooseRecipient,onState}) {
  CONFIG.queries ??= {};
  CONFIG.queries[queries.command]=onAuthority;
  CONFIG.queries[queries.verify]=request=>{
    const expected=pendingRequests.get(request?.challenge);
    return Boolean(expected && request.purpose==="request" && game.user.id===request.senderId
      && expected.userId===request.userId && expected.actorUuid===request.actorUuid && expected.sceneId===request.sceneId);
  };
  CONFIG.queries[queries.invite]=async request=>{
    const gm=authority();
    if (!gm?.active || gm.id!==request?.authorityId) return null;
    const verified=await endpoint(gm,queries.command,{action:"verifyInvitation",id:request.id,key:request.key});
    if (verified!==true) return null;
    const actorUuid=await chooseRecipient(request);
    if (!actorUuid) return null;
    links.set(request.id,{id:request.id,authorityId:gm.id,key:request.key});
    return {actorUuid};
  };
  CONFIG.queries[queries.state]=payload=>{
    const link=links.get(payload?.state?.id);
    if (!link || link.authorityId!==payload.authorityId || link.key!==payload.key) return false;
    acceptView(link,payload.state,onState);
    return true;
  };
}

export async function requestTrade(user,actorUuid,sceneId,onState) {
  const gm=authority();
  if (!gm?.active) return "noGM";
  const challenge=tradeKey();
  pendingRequests.set(challenge,{userId:user.id,actorUuid,sceneId});
  try {
    const result=await endpoint(gm,queries.command,{action:"invite",senderId:game.user.id,userId:user.id,actorUuid,sceneId,challenge},inviteTimeout+15_000);
    if (result?.status!=="open") return result?.status ?? "unavailable";
    const link={id:result.id,authorityId:gm.id,key:result.key};
    links.set(result.id,link);
    acceptView(link,result.state,onState);
    // Reconcile an offer delivered before this client registered the session.
    void sendTradeCommand(result.id,{action:"read"},onState);
    return "open";
  } catch (error) {
    console.error("Trudvang | Trade request failed",error);
    return "unavailable";
  } finally {
    pendingRequests.delete(challenge);
  }
}

export async function closeTrade(id) {
  const result=sendTradeCommand(id,{action:"cancel"},()=>{});
  links.delete(id);
  return result;
}

export async function sendTradeCommand(id,command,onState) {
  const link=links.get(id),gm=link && byId(link.authorityId);
  if (!gm?.active) return "unavailable";
  try {
    const result=await endpoint(gm,queries.command,{...command,id,key:link.key});
    if (result?.own && links.get(id)===link) acceptView(link,result,onState);
    return result?.error ?? result?.status ?? "unavailable";
  } catch(error) {
    console.error("Trudvang | Trade command failed",error);
    return "unavailable";
  }
}
