import { SESSION_STORAGE_KEY, TYPED_TEXT } from "./private-state";

/**
 * For the sign-in and the setup page, which the server gives to nobody whose
 * session goes on: it sends them to the app. So what was typed in a map in this
 * tab and not saved belongs to a session that is over, and goes before anything
 * is drawn, without waiting for the page's own script. The browser's other tabs
 * hear of it by the session's name that goes too, for a session can run out
 * without a word, and a published map asks nobody about one (KeptTextWatch.tsx).
 *
 * The pages that a sign-in link or a sign-in service leads to have no such
 * script: somebody who is signed in can open them, and stay signed in.
 */
export const NO_TYPED_TEXT = `(function(){try{for(var k=Object.keys(sessionStorage),i=0;i<k.length;i++)if(k[i].indexOf(${JSON.stringify(TYPED_TEXT)})===0)sessionStorage.removeItem(k[i])}catch(e){}try{localStorage.removeItem(${JSON.stringify(SESSION_STORAGE_KEY)})}catch(e){}})()`;
export const NoTypedText = () => <script dangerouslySetInnerHTML={{ __html: NO_TYPED_TEXT }} />;
