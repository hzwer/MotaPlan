'use strict';
const fs=require('node:fs'),path=require('node:path');

function save(file,data){
 fs.writeFileSync(file+'.tmp',JSON.stringify(data));
 fs.renameSync(file+'.tmp',file);
}

module.exports={save};
