export type FilePointer = {source:'project'|'candidate';path:string;label:string};
export type FileTextPart = {text:string;pointer?:FilePointer};

// Explicit syntax keeps ordinary paths and external URLs as plain text.
export function parseFilePointers(content:string):FileTextPart[] {
  const parts:FileTextPart[]=[];
  const pattern=/\[\[(file|candidate):([^\]\r\n]+)\]\]/g;
  let last=0;
  for(const match of content.matchAll(pattern)){
    const index=match.index;
    if(index>last)parts.push({text:content.slice(last,index)});
    const path=match[2].trim();
    const segments=path.split('/');
    if(path && !path.startsWith('/') && !path.includes('\\') && !path.includes('\0') &&
      segments.every(segment=>segment && segment!=='.' && segment!=='..')){
      parts.push({text:match[0],pointer:{source:match[1]==='candidate'?'candidate':'project',path,label:path}});
    }else parts.push({text:match[0]});
    last=index+match[0].length;
  }
  if(last<content.length)parts.push({text:content.slice(last)});
  return parts.length?parts:[{text:content}];
}
