'use strict';
const normalizeHostArchitecture=value=>({x64:'x86_64',aarch64:'arm64',x86:'i386'})[value]||value;
// A hybrid DLL may use an ordinary AMD64 or ARM64 COFF machine number.
// Validated CHPE information takes precedence over that header.
function peMachine(binary) {
  return binary.architecture || (typeof binary.machine === 'number'
    ? require('./binary-arch').peArchitecture(binary.machine) : binary.machine);
}
// Wine places ARM64, ARM64EC and ARM64X in one aarch64-windows namespace.
// Pairing and placement share that key while the measured PE facts stay intact.
function wineMachine(binary) {
  const machine = peMachine(binary);
  if (machine === 'arm64ec' || machine === 'arm64x') return 0xaa64;
  return typeof binary.machine === 'number' ? binary.machine : require('./binary-arch').peMachineCode(machine) || binary.machine;
}
function acceptsBinary(host,guest,_integration,binary={}){
 host=normalizeHostArchitecture(host);guest=normalizeHostArchitecture(guest);
 if(binary.format==='macho'){
  const cpus=binary.architectures || binary.cpuSlices;
  return !host||!cpus?.length||cpus.includes(host)?{accepted:true}:{accepted:false,reason:'Host library has no '+host+' Mach-O slice.'};
 }
 if(binary.format==='pe'){
  const machine=peMachine(binary);
  // Only an ARM64 Wine loader can execute the ARM code in ARM64EC/ARM64X.
  // An ARM64X library also exposes its native ARM64 face to ARM64 programs.
  if(host==='x86_64' && ['arm64','arm64ec','arm64x'].includes(machine))
    return {accepted:false,reason:'PE '+machine+' requires ARM64 Wine.'};
  const compatible = !guest || !machine || machine==='unknown' || guest===machine ||
    (guest==='x86_64' || guest==='arm64ec') && ['x86_64','arm64ec','arm64x'].includes(machine) ||
    (guest==='arm64' || guest==='arm64x') && ['arm64','arm64x'].includes(machine);
  return compatible ? {accepted:true} : {accepted:false,reason:'PE '+machine+' cannot load in '+guest+'.'};
 }
 return {accepted:true};
}
module.exports={acceptsBinary,normalizeHostArchitecture,peMachine,wineMachine};
