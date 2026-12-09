#import "Bell.h"
#import <AppKit/AppKit.h>
#import <UserNotifications/UserNotifications.h>

@implementation NativeBell {
    NSURL *_page;
    NSSound *_activeSound;
    long long _lastEnd;
    BOOL _requestedNotifications;
}

- (instancetype)initWithPage:(NSURL *)page {
    if ((self = [super init])) {
        _page = page.URLByStandardizingPath;
        _lastEnd = -1;
    }
    return self;
}

- (void)playSound {
    NSURL *wav = [NSBundle.mainBundle URLForResource:@"bronze-bell" withExtension:@"wav"];
    if (!wav) return;
    NSSound *sound = [[NSSound alloc] initWithContentsOfURL:wav byReference:YES];
    if (!sound) return;
    [_activeSound stop];
    _activeSound = sound;
    [sound play];
}

- (void)postNotificationWithEnd:(long long)end title:(NSString *)title body:(NSString *)body {
    if (!NSBundle.mainBundle.bundleIdentifier.length || (!title.length && !body.length)) return;
    UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
    void (^deliver)(void) = ^{
        UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
        content.title = title.length ? title : @"palantir";
        content.body = body ?: @"";
        NSString *identifier = [NSString stringWithFormat:@"palantir-bell-%lld", end];
        UNNotificationRequest *req = [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:nil];
        [center addNotificationRequest:req withCompletionHandler:nil];
    };
    if (!_requestedNotifications) {
        _requestedNotifications = YES;
        [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert) completionHandler:^(BOOL granted, NSError *error) {
            if (granted) deliver();
        }];
    } else {
        [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
            if (settings.authorizationStatus == UNAuthorizationStatusAuthorized ||
                settings.authorizationStatus == UNAuthorizationStatusProvisional) {
                deliver();
            }
        }];
    }
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id, NSString *))reply {
    NSURL *url = message.frameInfo.request.URL;
    if (!message.frameInfo.isMainFrame || !url.isFileURL || ![url.URLByStandardizingPath.path isEqual:_page.path] ||
        ![message.body isKindOfClass:NSDictionary.class]) {
        reply(nil, @"Unsupported bell request.");
        return;
    }
    NSDictionary *payload = message.body;
    id rawEnd = payload[@"end"];
    if (![rawEnd isKindOfClass:NSNumber.class]) {
        reply(nil, @"Missing bell timestamp.");
        return;
    }
    long long end = [rawEnd longLongValue];
    if (end == _lastEnd) {
        reply(@{@"played": @NO, @"duplicate": @YES}, nil);
        return;
    }
    _lastEnd = end;

    BOOL playAudio = ![payload[@"sound"] isKindOfClass:NSNumber.class] || [payload[@"sound"] boolValue];
    if (playAudio) [self playSound];

    NSString *title = [payload[@"title"] isKindOfClass:NSString.class] ? payload[@"title"] : @"palantir";
    NSString *body = [payload[@"body"] isKindOfClass:NSString.class] ? payload[@"body"] : @"";
    if (body.length) [self postNotificationWithEnd:end title:title body:body];

    reply(@{@"played": @(playAudio)}, nil);
}

@end
