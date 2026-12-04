export type ActivationInvite={token:string;workspaceId:string};
export function parseActivationFragment(hash:string):{handled:boolean;invite:ActivationInvite|null}{
 const params=new URLSearchParams(hash.startsWith('#')?hash.slice(1):hash);
 if(!params.has('activate'))return {handled:false,invite:null};
 const tokens=params.getAll('activate'),workspaces=params.getAll('workspace');
 const token=tokens[0],workspaceId=workspaces[0];
 if(tokens.length!==1||workspaces.length!==1||!/^[A-Za-z0-9_-]{43}$/.test(token||'')||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workspaceId||''))return {handled:true,invite:null};
 return {handled:true,invite:{token,workspaceId}};
}
