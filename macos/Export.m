#import "Export.h"
#import <AppKit/AppKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

static NSString *SanitizeFilename(id raw) {
    if (![raw isKindOfClass:NSString.class]) return @"palantir-chronicle.json";
    NSString *name = [((NSString *)raw).lastPathComponent stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (!name.length || [name isEqualToString:@"."] || [name isEqualToString:@".."]) {
        return @"palantir-chronicle.json";
    }
    if ([name.lowercaseString hasSuffix:@".csv"]) return name;
    return [name.lowercaseString hasSuffix:@".json"] ? name : [name stringByAppendingString:@".json"];
}

@implementation ChronicleExport {
    NSURL *_page;
}

- (instancetype)initWithPage:(NSURL *)page {
    if ((self = [super init])) {
        _page = page.URLByStandardizingPath;
    }
    return self;
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id, NSString *))reply {
    NSURL *url = message.frameInfo.request.URL;
    if (!message.frameInfo.isMainFrame || !url.isFileURL || ![url.URLByStandardizingPath.path isEqual:_page.path] ||
        ![message.body isKindOfClass:NSDictionary.class]) {
        reply(nil, @"Unsupported export request.");
        return;
    }
    NSDictionary *payload = message.body;
    id rawContent = payload[@"content"];
    if (![rawContent isKindOfClass:NSString.class]) {
        reply(nil, @"Missing export content.");
        return;
    }
    NSString *content = rawContent;
    NSString *filename = SanitizeFilename(payload[@"filename"]);

    NSSavePanel *panel = [NSSavePanel savePanel];
    panel.nameFieldStringValue = filename;
    panel.allowedContentTypes = [filename.lowercaseString hasSuffix:@".csv"] ? @[UTTypeCommaSeparatedText] : @[UTTypeJSON];
    panel.canCreateDirectories = YES;

    void (^finish)(NSModalResponse) = ^(NSModalResponse response) {
        if (response != NSModalResponseOK || !panel.URL) {
            reply(@{@"status": @"cancelled"}, nil);
            return;
        }
        NSError *error = nil;
        BOOL ok = [content writeToURL:panel.URL atomically:YES encoding:NSUTF8StringEncoding error:&error];
        if (!ok) {
            reply(@{@"status": @"error", @"message": error.localizedDescription ?: @"Could not save chronicle file."}, nil);
            return;
        }
        reply(@{@"status": @"saved"}, nil);
    };

    NSWindow *window = message.webView.window;
    if (window) {
        [panel beginSheetModalForWindow:window completionHandler:finish];
    } else {
        [panel beginWithCompletionHandler:finish];
    }
}

@end
