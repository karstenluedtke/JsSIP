// C5: CallOptions.eventHandlers. The eventHandlers of UA.call() are typed as
// the listeners of the session events, so that a handler gets the event
// type of its event. This suite mostly has to compile.

import type { RTCSessionEventHandlers } from '../../RTCSession';
import type { CallOptions } from '../../UA';
import { installWebRTC } from '../include/webrtc';
import {
	CalleePeer,
	finish,
	PEER_URI,
	settle,
	startedUA,
} from './include/peers';

import '../include/common';

describe('C5: typed eventHandlers of UA.call()', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test('each handler gets the event of its type', async () => {
		const socket = new CalleePeer();
		const ua = await startedUA(socket);

		const seen: string[] = [];

		const eventHandlers: Partial<RTCSessionEventHandlers> = {
			// Each parameter is typed by its event, with no annotation here.
			progress: ({ originator, response }) =>
				seen.push(`progress:${originator}:${response?.status_code}`),
			accepted: ({ originator }) => seen.push(`accepted:${originator}`),
			confirmed: ({ originator }) => seen.push(`confirmed:${originator}`),
		};

		const options: CallOptions = {
			mediaConstraints: { audio: true, video: false },
			eventHandlers,
		};

		const session = ua.call(PEER_URI, options);

		await settle();
		await finish(ua, session);

		expect(seen).toEqual([
			'progress:remote:180',
			'accepted:remote',
			'confirmed:local',
		]);
	});
});
