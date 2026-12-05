import { randomUUID } from 'node:crypto';
import type { Store } from './store.ts';

export type FolderKind = 'projects' | 'conversations';

export class OrganizationService {
  private store:Store;
  constructor(store:Store) { this.store=store; }
  private folder(id:string, kind:FolderKind, projectId:string|null) {
    const row=this.store.db.prepare(`SELECT id,parent_id AS parentId,kind,project_id AS projectId,name
      FROM navigation_folders WHERE id=?`).get(id) as any;
    if(!row || row.kind!==kind || row.projectId!==projectId)throw new Error('folder outside scope');
    return row;
  }
  list(kind:FolderKind, projectId:string|null) {
    if(kind==='conversations')this.store.projectPath(projectId!);
    return this.store.db.prepare(`SELECT id,parent_id AS parentId,kind,project_id AS projectId,name
      FROM navigation_folders WHERE kind=? AND project_id IS ? ORDER BY name,id`).all(kind,projectId);
  }
  create(kind:FolderKind,projectId:string|null,name:string,parentId:string|null=null) {
    if(kind==='conversations')this.store.projectPath(projectId!);
    if(!name.trim()||name.length>80)throw new Error('invalid folder name');
    if(parentId)this.folder(parentId,kind,projectId);
    const id=randomUUID();
    this.store.db.prepare('INSERT INTO navigation_folders VALUES (?,?,?,?,?,?)')
      .run(id,kind,projectId,parentId,name.trim(),new Date().toISOString());
    return {id,kind,projectId,parentId,name:name.trim()};
  }
  moveFolder(id:string,parentId:string|null) {
    const row=this.store.db.prepare('SELECT kind,project_id AS projectId FROM navigation_folders WHERE id=?')
      .get(id) as {kind:FolderKind;projectId:string|null}|undefined;
    if(!row)throw new Error('unknown folder');
    if(parentId){
      this.folder(parentId,row.kind,row.projectId);
      let cursor:string|null=parentId;
      while(cursor){
        if(cursor===id)throw new Error('folder cycle');
        const parent=this.store.db.prepare('SELECT parent_id AS parentId FROM navigation_folders WHERE id=?')
          .get(cursor) as {parentId:string|null};
        cursor=parent.parentId;
      }
    }
    this.store.db.prepare('UPDATE navigation_folders SET parent_id=? WHERE id=?').run(parentId,id);
  }
  renameFolder(id:string,name:string) {
    if(!name.trim()||name.length>80)throw new Error('invalid folder name');
    const result=this.store.db.prepare('UPDATE navigation_folders SET name=? WHERE id=?')
      .run(name.trim(),id);
    if(!result.changes)throw new Error('unknown folder');
  }
  projectDetails(projectId:string) {
    this.store.projectPath(projectId);
    return this.store.db.prepare(`SELECT folder_id AS folderId,display_name AS displayName,instructions
      FROM project_organization WHERE project_id=?`).get(projectId) ??
      {folderId:null,displayName:null,instructions:''};
  }
  setProject(projectId:string,folderId:string|null,displayName:string|null,instructions:string) {
    this.store.projectPath(projectId);
    if(folderId)this.folder(folderId,'projects',null);
    if(displayName!==null && (!displayName.trim()||displayName.length>120))throw new Error('invalid project name');
    if(instructions.length>16000)throw new Error('project instructions too long');
    this.store.db.prepare(`INSERT INTO project_organization(project_id,folder_id,display_name,instructions)
      VALUES (?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET folder_id=excluded.folder_id,
      display_name=excluded.display_name,instructions=excluded.instructions`)
      .run(projectId,folderId,displayName?.trim()??null,instructions);
    return this.projectDetails(projectId);
  }
  setConversation(conversationId:string,folderId:string|null) {
    const row=this.store.db.prepare('SELECT project_id AS projectId FROM conversations WHERE id=?')
      .get(conversationId) as {projectId:string}|undefined;
    if(!row)throw new Error('unknown conversation');
    if(folderId)this.folder(folderId,'conversations',row.projectId);
    this.store.db.prepare(`INSERT INTO conversation_organization(conversation_id,folder_id) VALUES (?,?)
      ON CONFLICT(conversation_id) DO UPDATE SET folder_id=excluded.folder_id`).run(conversationId,folderId);
    return {conversationId,folderId};
  }
}
