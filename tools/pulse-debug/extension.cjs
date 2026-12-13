"use strict";
const vscode=require("vscode");

exports.activate=async function(context){
  const {readStudy,replayAdapter}=await import("./adapter.mjs");
  const study=await readStudy();
  const factory={
    createDebugAdapterDescriptor(){
      const messages=new vscode.EventEmitter();
      const player=replayAdapter(study,message=>messages.fire(message));
      const adapter={
        onDidSendMessage:messages.event,
        handleMessage:player.command,
        dispose(){player.dispose();messages.dispose();}
      };
      return new vscode.DebugAdapterInlineImplementation(adapter);
    }
  };
  context.subscriptions.push(vscode.debug.registerDebugAdapterDescriptorFactory("ecg-pulse",factory));
  context.subscriptions.push(vscode.commands.registerCommand("ecgPulse.copyReplay",async()=>{
    const session=vscode.debug.activeDebugSession;
    if(session?.type!=="ecg-pulse")return;
    const {url}=await session.customRequest("ecgReplayLink");
    if(!url.startsWith("https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?"))
      throw Error("Invalid replay address.");
    await vscode.env.clipboard.writeText(url);
    vscode.window.setStatusBarMessage("Copied 3D replay link",3000);
  }));
};
