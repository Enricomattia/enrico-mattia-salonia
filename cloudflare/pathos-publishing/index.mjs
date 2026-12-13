import reader from './.generated/reader.mjs';
import {servePublication} from './publication.mjs';

export default {
  fetch(request,env){
    return servePublication(request,env,reader);
  }
};
