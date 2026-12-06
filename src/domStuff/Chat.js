import GameManager from "../things/GameManager";
import NetworkManager from "../things/NetworkManager";
import { sendDiscordMessage } from "./DiscordStuff";
import { isDomPanelOpen } from "./domPanels.js";

const sect = document.getElementById('chat-section');
const messages = document.getElementById('chatMessages');
const textInput = document.getElementById('chatInput');

let isChatting = false;
let message = "";
let network;
let scene;
let chatMessageHandler = null;

export function chatNetwork() {
    network = NetworkManager.instance;
    const netMessages = (d) => {
        addMessage(d.message)
    }

    // chatNetwork runs on every level load (setupNet) but the socket is the
    // persistent NetworkManager singleton, so a plain .on() would stack one
    // listener per visited level and each incoming chat message would be
    // appended N times. Replace (not stack), same convention as the other
    // per-level listeners (Days 14/19/20).
    if (chatMessageHandler) {
        network.socket.off('globalChatMessageUpdate', chatMessageHandler);
    }
    chatMessageHandler = ({ id, data }) => {
        netMessages(data);
    };
    network.socket.on('globalChatMessageUpdate', chatMessageHandler);
}

export function getChatting() {
    return isChatting;
}

export function setScene(s) {
    scene = s;
}

export default function setupChat() {
    let fadeTimer;
    textInput.addEventListener('focus', () => {
        isChatting = true;
        // No level scene is live yet during Boot/Preloader, so there is no
        // keyboard to disable — without the guard, focusing chat during
        // boot threw here and the player kept moving while typing.
        const kb = scene?.input?.keyboard;
        kb?.resetKeys();
        if (kb) kb.enabled = false;
        clearTimeout(fadeTimer);
        messages.classList.add('active');
        messages.scrollTop = messages.scrollHeight;
    });

    textInput.addEventListener('blur', () => {
        isChatting = false;
        const kb = scene?.input?.keyboard;
        kb?.resetKeys();
        if (kb) kb.enabled = true;
        fadeTimer = setTimeout(()=> {
        messages.classList.remove('active');
        messages.scrollTop = messages.scrollHeight;
        },2000);
    });

    document.addEventListener('mousedown', (e) => {
        textInput.blur();
    })
    // Touch mirror of the above: the game canvas and on-screen buttons all
    // preventDefault their touchstart, which suppresses the browser's
    // synthesized mousedown — so without this, tapping the game area on a
    // phone would never blur the chat input and the keyboard would stay
    // disabled. Passive: no need to block scrolling here, just blur.
    document.addEventListener('touchstart', (e) => {
        textInput.blur();
    }, { passive: true })
    textInput.addEventListener('mousedown', (e) => {
        e.stopPropagation();
    })
    textInput.addEventListener('touchstart', (e) => {
        e.stopPropagation();
    })
    textInput.addEventListener('mouseup', (e) => {
        e.stopPropagation();
    })
    textInput.addEventListener('touchend', (e) => {
        e.stopPropagation();
    })

    window.addEventListener('keydown', (e) => {
        if (isChatting) {
            if (e.code === 'Escape') {
                e.preventDefault();
                textInput.blur();
            }
        }

        if (e.code === 'Enter') {
            // Ignore key repeat: holding Enter re-fires keydown ~30x/sec and
            // each one focuses the input or sends the message, so the panel
            // flickers and the game keyboard churns disabled/enabled on
            // every fire (same class as the Phaser keydown-repeat guards).
            // The touch menu's synthetic Enter has no repeat flag, so it
            // still opens chat.
            if (e.repeat) return;
            // Enter belongs to the focused control first: a DOM panel
            // (community maps, inventory, shop, pick) or any focused
            // button/field (Home's Community Maps button, the map-code
            // search, the finish-panel name box) must get its Enter
            // instead of chat stealing focus behind it. The touch
            // menu's synthetic Enter targets the document, not a
            // control, so it still opens chat.
            if (isDomPanelOpen()) return;
            const target = e.target;
            if (target !== textInput && target?.closest?.(
                'button, input, select, textarea, a, '
                + '[contenteditable="true"], [role="button"]')) return;
            e.preventDefault(); // prevents default behavior like newline
            if (!isChatting) {
                textInput.focus();
            } else {
                message = textInput.value; // use .value for input/textarea
                if (/^\s*$/.test(message)) {
                    textInput.value = ""; // clear after sending
                    textInput.blur();
                    return;
                };
                sendDiscordMessage(message);
                message = GameManager.name.text + ": " + textInput.value; // use .value for input/textarea
                addMessage(message);
                network?.socket?.emit('globalChatMessageRequest', { player: GameManager.name.text, message });
                textInput.value = ""; // clear after sending
                textInput.blur();
            }
        }
    });
}


function addMessage(tx) {
    const newMessage = document.createElement('div');
    newMessage.className = 'chatMessage';
    newMessage.textContent = tx;
    messages.appendChild(newMessage);
    // Bound DOM growth: a busy multiplayer session could otherwise stack
    // chat nodes without limit. Oldest messages drop off first; the list
    // stays scrolled to the bottom exactly as before.
    while (messages.children.length > 100) {
        messages.removeChild(messages.firstChild);
    }
    messages.scrollTop = messages.scrollHeight;
}
