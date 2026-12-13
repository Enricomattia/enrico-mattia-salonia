import {randomBytes} from 'node:crypto';
import {inviteHash} from './publication.mjs';

const slot=Number(process.argv[2]);
if(!Number.isInteger(slot)||slot<1||slot>20){
  process.stderr.write('Usage: node invite.mjs <slot 1–20>\n');
  process.exitCode=1;
}else{
  const code=randomBytes(16).toString('hex');
  process.stdout.write('Private invitation: '+code+'\n');
  process.stdout.write("INSERT INTO publications (slot, invite_hash) VALUES ("+slot+", '"+await inviteHash(code)+"');\n");
}
