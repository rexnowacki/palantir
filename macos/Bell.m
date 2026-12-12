#import "Bell.h"
#import <AppKit/AppKit.h>
#import <UserNotifications/UserNotifications.h>

@implementation NativeBell {
    NSURL *_page;
    NSSound *_activeSound;
    long long _lastEnd;
}

- (instancetype)initWithPage:(NSURL *)page {
    if ((self = [super init])) {
        _page = page.URLByStandardizingPath;
        _lastEnd = -1;
    }
    return self;
}

- (BOOL)playSound {
    NSURL *wav = [NSBundle.mainBundle URLForResource:@"bronze-bell" withExtension:@"wav"];
    if (!wav) return NO;
    NSSound *sound = [[NSSound alloc] initWithContentsOfURL:wav byReference:YES];
    if (!sound) return NO;
    [_activeSound stop];
    _activeSound = sound;
    return [sound play];
}

- (void)postNotificationIfAuthorizedWithEnd:(long long)end title:(NSString *)title body:(NSString *)body {
    if (!NSBundle.mainBundle.bundleIdentifier.length || (!title.length && !body.length)) return;
    UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
    [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
        if (settings.authorizationStatus != UNAuthorizationStatusAuthorized &&
            settings.authorizationStatus != UNAuthorizationStatusProvisional) {
            return;
        }
        UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
        content.title = title.length ? title : @"palantir";
        content.body = body ?: @"";
        NSString *identifier = [NSString stringWithFormat:@"palantir-bell-%lld", end];
        UNNotificationRequest *req = [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:nil];
        [center addNotificationRequest:req withCompletionHandler:nil];
    }];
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
    NSString *action = [payload[@"action"] isKindOfClass:NSString.class] ? payload[@"action"] : @"ring";

    if ([action isEqualToString:@"preview"]) {
        BOOL played = [self playSound];
        reply(@{@"played": @(played)}, nil);
        return;
    }

    if ([action isEqualToString:@"requestNotifications"]) {
        if (!NSBundle.mainBundle.bundleIdentifier.length) {
            reply(@{@"granted": @NO, @"status": @"unavailable"}, nil);
            return;
        }
        UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
        [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert) completionHandler:^(BOOL granted, NSError *error) {
            dispatch_async(dispatch_get_main_queue(), ^{
                reply(@{@"granted": @(granted), @"status": granted ? @"authorized" : @"denied"}, nil);
            });
        }];
        return;
    }

    id rawEnd = payload[@"end"];
    if (![rawEnd isKindOfClass:NSNumber.class]) {
        reply(nil, @"Missing bell timestamp.");
        return;
    }
    reply([self ring:payload], nil);
}

- (NSDictionary *)ring:(NSDictionary *)payload {
    long long end = [payload[@"end"] longLongValue];
    if (end == _lastEnd) {
        return @{@"played": @NO, @"notified": @NO, @"duplicate": @YES};
    }
    _lastEnd = end;

    BOOL playAudio = [payload[@"sound"] isKindOfClass:NSNumber.class] ? [payload[@"sound"] boolValue] : NO;
    BOOL notify = [payload[@"notify"] isKindOfClass:NSNumber.class] ? [payload[@"notify"] boolValue] : NO;
    BOOL played = playAudio ? [self playSound] : NO;

    NSString *title = [payload[@"title"] isKindOfClass:NSString.class] ? payload[@"title"] : @"palantir";
    NSString *body = [payload[@"body"] isKindOfClass:NSString.class] ? payload[@"body"] : @"";
    if (notify && body.length) {
        [self postNotificationIfAuthorizedWithEnd:end title:title body:body];
    }

    return @{@"played": @(played), @"notified": @(notify)};
}

@end
