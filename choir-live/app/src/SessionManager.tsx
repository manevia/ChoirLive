import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {invitationLink,roles,sessionRequest,type Session,type InvitationRole} from './sessionInvitations';
import './ChoirRoom.css';
import {parseActivationFragment,type ActivationInvite} from './activationInvitation';
type Workspace={email:string;workspaceId:string;workspaceName:string;active:boolean};
type Login=Workspace&{authToken:string};
type Listing=Pick<Session,'room'|'title'|'startsAt'|'expiresAt'>&{status:'active'|'scheduled'};
type Past=Pick<Session,'room'|'title'|'startsAt'|'expiresAt'>&{endedAt:number;status:'ended'|'expired'|'cancelled'};
const labels:Record<InvitationRole,string>={singer:'Singer',conductor:'Conductor',engineer:'Sound engineer'};
function activationLink(workspaceId:string,token:string){
 const url=new URL(window.location.pathname,window.location.origin);
 url.searchParams.set('view','workspace');
 url.hash=new URLSearchParams({activate:token,workspace:workspaceId}).toString();
 return url.href;
}
export default function SessionManager(){
 const [mode,setMode]=useState<'login'|'register'>('login');
 const [email,setEmail]=useState('');
 const [password,setPassword]=useState('');
 const [workspaceName,setWorkspaceName]=useState('');
 const [account,setAccount]=useState<Login|null>(null);
 const [title,setTitle]=useState('Choir rehearsal');
 const [minutes,setMinutes]=useState(120);
 const [scheduled,setScheduled]=useState(false);
 const [scheduleDate,setScheduleDate]=useState('');
 const [history,setHistory]=useState<Past[]>([]);
 const [sessions,setSessions]=useState<Listing[]>([]);
 const [selected,setSelected]=useState<Session|null>(null);
 const [busy,setBusy]=useState(false);
 const [status,setStatus]=useState('');
 const [approvalId,setApprovalId]=useState('');
 const [adminCode,setAdminCode]=useState('');
 const [issuedLink,setIssuedLink]=useState('');
 const [activationInvite,setActivationInvite]=useState<ActivationInvite|null>(null);
 const attempted=useRef(false);
 useLayoutEffect(()=>{
  const capture=()=>{
   const parsed=parseActivationFragment(window.location.hash);
   if(!parsed.handled)return;
   // Keep the invitation only in memory. Scrub even malformed activation
   // fragments before any sign-in or network request can use the token.
   try{
    window.history.replaceState(window.history.state,'',window.location.pathname+window.location.search);
   }catch{
    setActivationInvite(null);
    setStatus('Unable to clear the private invitation URL. Reopen the original link in a supported browser.');
    return;
   }
   attempted.current=false;
   setActivationInvite(parsed.invite);
   if(!parsed.invite)setStatus('Invalid activation link. Request a fresh link from your administrator.');
  };
  capture();
  window.addEventListener('hashchange',capture);
  return()=>window.removeEventListener('hashchange',capture);
 },[]);
 const update=async (authToken:string)=>{
  const [workspace,list,past]=await Promise.all([sessionRequest<Workspace>('workspace',{authToken}),sessionRequest<Listing[]>('listSessions',{authToken}),sessionRequest<Past[]>('rehearsalHistory',{authToken})]);
  setAccount({...workspace,authToken});setSessions(list);setHistory(past);
 };
 const perform=async(fn:()=>Promise<void>)=>{
  if(busy)return;setBusy(true);setStatus('');
  try{await fn();}catch(e){setStatus(String(e));}finally{setBusy(false);}
 };
 useEffect(()=>{
  if(busy||!account||account.active||!activationInvite||account.workspaceId!==activationInvite.workspaceId)return;
  if(attempted.current)return;
  attempted.current=true;
  void perform(async()=>{
   await sessionRequest('redeemActivationLink',{authToken:account.authToken,token:activationInvite.token});
   // The fragment was removed before sign-in; discard the in-memory token now.
   setActivationInvite(current=>current?.token===activationInvite.token?null:current);
   await update(account.authToken);
   setStatus('Workspace activated securely. You can now create rehearsal sessions.');
  });
 },[account,activationInvite,busy]);
 const signIn=()=>perform(async()=>{
  const result=await sessionRequest<Login>(mode==='register'?'registerAccount':'loginAccount',{email,password,workspaceName});
  setAccount(result);setPassword('');setSelected(null);await update(result.authToken);
  setStatus(result.active?'Welcome to your choir workspace.':'Workspace created. Request administrator activation before hosting rehearsals.');
 });
 const signOut=()=>perform(async()=>{
  if(account)await sessionRequest('logoutAccount',{authToken:account.authToken});
  setAccount(null);setSessions([]);setHistory([]);setSelected(null);setPassword('');setStatus('Signed out.');
 });
 const create=()=>perform(async()=>{
  if(!account?.active)return;
  const startsAt=scheduled?new Date(scheduleDate).getTime():undefined;
  if(scheduled&&(!startsAt||startsAt<=Date.now()))throw Error('Choose a future rehearsal date and time');
  const result=await sessionRequest<Session>('createSession',{title:title.trim(),minutes,startsAt,authToken:account.authToken});
  setSelected(result);await update(account.authToken);setStatus(scheduled?'Rehearsal scheduled. Share its invitations in advance.':'Rehearsal created. Copy the role invitations below.');
 });
 const end=(room:string)=>perform(async()=>{
  if(!account||!window.confirm('End or cancel this rehearsal and invalidate its invitations?'))return;
  await sessionRequest('endSession',{room,authToken:account.authToken});if(selected?.room===room)setSelected(null);await update(account.authToken);setStatus('Rehearsal ended.');
 });
 const rotate=(room:string)=>perform(async()=>{
  if(!account||!window.confirm('Replace the old invitation links with new ones? Existing connected participants can remain connected.'))return;
  const result=await sessionRequest<Session>('rotateInvitations',{room,authToken:account.authToken});
  setSelected(result);setStatus('New invitations created. Previous links no longer admit new participants.');
 });
 return <section id="sessions" className="choir-app"><div className="choir-shell">
  <div className="choir-top"><div><span className="choir-kicker">CHOIRLIVE · CHOIR WORKSPACES</span><h2>{account?'Your rehearsal workspace':'Create or sign into your choir workspace'}</h2><p>Independent workspaces, role invitations and account-based access.</p></div></div>
  {!account?<div className="choir-form">
   <label>Email<input type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}/></label>
   <label>Password<input type="password" autoComplete={mode==='register'?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)}/></label>
   {mode==='register'&&<label>Choir or organization name<input maxLength={64} value={workspaceName} onChange={e=>setWorkspaceName(e.target.value)}/></label>}
   <button disabled={busy||!email||!password||(mode==='register'&&!workspaceName.trim())} onClick={()=>void signIn()}>{mode==='register'?'Register workspace':'Sign in'}</button>
   <button disabled={busy} onClick={()=>{setMode(mode==='login'?'register':'login');setPassword('');}}>{mode==='login'?'Create an account':'Already registered? Sign in'}</button>
   <p className="choir-hint">New accounts need manual activation. Billing and email verification are not yet connected. Use a unique password of at least 12 characters.</p>
  </div>:<>
   <div className="choir-panel"><h3>{account.workspaceName}</h3><p>{account.email} · {account.active?'Hosting activated':'Awaiting activation'}</p>
   <p className="choir-hint">Workspace ID: {account.workspaceId}</p>
   <div className="choir-actions"><button disabled={busy} onClick={()=>void perform(()=>update(account.authToken))}>Refresh workspace</button><button disabled={busy} onClick={()=>void signOut()}>Sign out</button></div>
   {!account.active&&<p>A platform administrator can send you a secure, single-use activation link. Open the link and sign in to activate your choir. No administrator code is needed.</p>}
   {!account.active&&activationInvite&&account.workspaceId!==activationInvite.workspaceId&&<p className="choir-hint" role="alert">This invitation belongs to another choir workspace. Sign in using the correct choir administrator account.</p>}
   </div>
   {account.active&&<div className="choir-form">
    <label>Rehearsal title<input maxLength={64} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <label>Duration (minutes)<input type="number" min={15} max={480} value={minutes} onChange={e=>setMinutes(Number(e.target.value))}/></label>
    <label>Rehearsal start<select value={scheduled?'later':'now'} onChange={e=>setScheduled(e.target.value==='later')}><option value="now">Start now</option><option value="later">Schedule for later</option></select></label>
    {scheduled&&<label>Start date and time (your local time)<input type="datetime-local" value={scheduleDate} onChange={e=>setScheduleDate(e.target.value)}/></label>}
    <button disabled={busy||!title.trim()||minutes<15||minutes>480||(scheduled&&!scheduleDate)} onClick={()=>void create()}>{scheduled?'Schedule rehearsal & invitations':'Create session & invitations'}</button>
   </div>}
   <div className="choir-panel"><h3>Active and upcoming rehearsals</h3>{sessions.length===0&&<p>No active or upcoming rehearsals.</p>}{sessions.map(s=><div className="choir-person" key={s.room}><span>{s.title}<small>{s.status==='scheduled'?'Scheduled':'Active'} · {new Date(s.startsAt).toLocaleString()} – {new Date(s.expiresAt).toLocaleString()}</small></span><div className="choir-actions"><button disabled={busy} onClick={()=>void rotate(s.room)}>Regenerate links</button><button disabled={busy} className="danger" onClick={()=>void end(s.room)}>{s.status==='scheduled'?'Cancel':'End'}</button></div></div>)}</div>
   <div className="choir-panel"><h3>Rehearsal history</h3><p className="choir-hint">Last 50 completed rehearsals within 180 days. Recordings are not stored here.</p>{history.length===0&&<p>No completed rehearsals yet.</p>}{history.map(s=><div className="choir-person" key={s.room}><span>{s.title}<small>{new Date(s.startsAt).toLocaleString()} · {s.status}</small></span><small>{new Date(s.endedAt).toLocaleString()}</small></div>)}</div>
   {selected&&<div className="choir-panel"><h3>Invitations: {selected.title}</h3><p>Starts {new Date(selected.startsAt).toLocaleString()} · Expires {new Date(selected.expiresAt).toLocaleString()}</p>{roles.map(role=><div key={role} className="choir-person"><span>{labels[role]}</span><div className="choir-actions"><button onClick={async()=>{try{await navigator.clipboard.writeText(invitationLink(selected,role));setStatus(labels[role]+' invitation copied.');}catch{setStatus('Clipboard unavailable; open the invitation in a new tab.');}}}>Copy {labels[role]} link</button><a href={invitationLink(selected,role)} target="_blank" rel="noreferrer">Open invitation</a></div></div>)}
    <p className="choir-hint">Share links privately with their intended roles. Session invitations and schedule survive server restarts when persistent storage is available. Participants must rejoin after a restart. Regenerate links if you no longer have the original links.</p></div>}
  </>}
  <details className="choir-panel"><summary>Platform administrator · Issue activation link</summary>
   <p className="choir-hint">For verified choir registrations only. The platform administrator enters the master authorization code here; choir owners never need it. Links are restricted to the named workspace, expire after 24 hours, and can be used only once.</p>
   <div className="choir-form">
    <label>Workspace ID<input value={approvalId} onChange={e=>setApprovalId(e.target.value)}/></label>
    <label>Platform authorization code<input type="password" autoComplete="off" value={adminCode} onChange={e=>setAdminCode(e.target.value)}/></label>
    <button disabled={busy||!approvalId||!adminCode} onClick={()=>void perform(async()=>{
     if(!window.confirm('Confirm you have independently verified this choir owner and authorization to activate the workspace. Generate a one-use activation link?'))return;
     const result=await sessionRequest<{token:string;expiresAt:number}>('createActivationLink',{workspaceId:approvalId.trim(),adminCode});
     setAdminCode('');
     setIssuedLink(activationLink(approvalId.trim(),result.token));
     setStatus('Secure activation link generated. Share it privately with the registered choir owner. Generating another link will revoke this one.');
    })}>Generate secure activation link</button>
    {issuedLink&&<div className="choir-panel"><p className="choir-hint">This link grants activation to the verified workspace owner only. Treat it as confidential. Copy it now; it cannot be retrieved again.</p>
     <button onClick={()=>void navigator.clipboard.writeText(issuedLink).then(()=>setStatus('Activation link copied.')).catch(()=>setStatus('Clipboard unavailable; use your browser copy control.'))}>Copy activation link</button>
     <p className="choir-hint">Link generated. Send privately to the workspace owner; do not post it publicly.</p>
    </div>}
   </div>
  </details>
  <p className="choir-status" role="status">{status}</p>
 </div></section>;
}
